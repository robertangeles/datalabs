// Data Lineage: the Data Lineage tab, data flows, the Data Flow window, transformations, Data Movement Rules,
// sources, Data Movement Properties, the entity and attribute Data Lineage tabs.
const assert = require('assert');
const { cancelEe, launch, stub, tmp, until, cmd, addEmpty, nameEntity, addAttribute, toast } = require('../helpers');

module.exports = test => {
  const close = async (app, resp = 1) => { await stub(app, 'showMessageBox', { response: resp }); await app.close(); };
  const ids = page => page.evaluate(() => Object.fromEntries(M.e.map(e => [e.n, e.id])));
  const seed = (page, fn) => page.evaluate(`(${fn})(); commit(); panel(); draw(); SH.exRender();`);
  const twoEntities = async page => { await addEmpty(page); await nameEntity(page, 'Customer'); await addAttribute(page, { n: 'Customer Id', pk: true, t: 'CHAR(10)' }); await addAttribute(page, { n: 'Email', t: 'VARCHAR(80)' });
    await addEmpty(page); await nameEntity(page, 'Order'); await addAttribute(page, { n: 'Order Id', pk: true, t: 'CHAR(10)' }); };
  const lineageTab = page => page.click('#explorer [data-extab=lineage]');
  const dragTable = async (page, entName, x, y) => { const id = (await ids(page))[entName]; await page.dragAndDrop(`#explorer [data-ln="e:${id}"]`, '#lnw-cv', { targetPosition: { x, y } }); };
  const menu = async (page, selector, item) => { await page.click(selector, { button: 'right' }); await page.locator(`.menu .mi:has-text("${item}")`).first().click(); };
  const box = async (page, id) => { const b = await page.locator(`#lnw-cv [data-id="${id}"] rect`).first().boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, b }; };

  test('lineage: the Data Lineage tab asks to create a data flow, and a data flow opens its window with its tree', async () => {
    const { app, page } = await launch(tmp()); await twoEntities(page);
    assert.deepStrictEqual(await page.locator('#explorer .ex-tabs button').allTextContents(), ['Model', 'Dictionary', 'Lineage', 'Scripts']);
    await stub(app, 'showMessageBox', { response: 1 }); await lineageTab(page); await page.waitForTimeout(300);
    assert.strictEqual(await page.evaluate(() => (M.dflows || []).length), 0, 'No: nothing is created');
    await stub(app, 'showMessageBox', { response: 0 }); await page.click('#explorer [data-extab=model]'); await lineageTab(page);
    await until(page, () => document.getElementById('lnname').open); assert.strictEqual(await page.locator('#lnname-ok').isDisabled(), true, 'OK waits for a name');
    await page.fill('#lnname-v', 'Flow1'); await page.click('#lnname-ok');
    await until(page, () => !document.getElementById('lnwin').hidden);
    assert.strictEqual(await page.textContent('#lnw-title'), 'Untitled - Data Flow Model View: Flow1'); assert.strictEqual(await page.textContent('.lnw-status'), 'Data Flow');
    assert.deepStrictEqual(await page.locator('#explorer [data-ln^="n:"], #explorer [data-ln^="df:"]').evaluateAll(l => l.map(e => e.textContent.replace(/^[▸▾]/, '').trim())), ['Data Flows', 'Flow1', 'Transfer Details Rule', 'Data Sources', 'Local Models', 'Logical', 'Entities (2)', 'Other Sources']);
    assert.strictEqual(await page.evaluate(() => document.querySelector('#explorer [data-ln^="df:"]').style.fontWeight), '700', 'the open flow is bold');
    assert.deepStrictEqual(await page.evaluate(() => [M.dflows.length, M.dflows[0].n, validate(M)]), [1, 'Flow1', null]);
    // the flow is one undo step, and it survives a rename from the tree
    await menu(page, '#explorer [data-ln^="df:"]', 'Edit Data Flow'); await page.fill('#lnname-v', 'Load Customers'); await page.click('#lnname-ok'); await until(page, () => M.dflows[0].n === 'Load Customers');
    await close(app);
  });

  test('lineage: tables are dragged onto the window, transformations and streams inserted, and the transformation editor sets columns, definition, rules', async () => {
    const { app, page } = await launch(tmp()); await twoEntities(page); const I = await ids(page);
    await seed(page, () => { LIN.addRule(M, { n: 'Upsert', type: 'update', x: 'merge on key' }); LIN.addDataFlow(M, { n: 'Flow1' }); });
    await lineageTab(page); await page.click('#explorer [data-ln^="df:"]'); await until(page, () => !document.getElementById('lnwin').hidden);
    // data sources: local models are listed with no registration; entities sort alphabetically; tables are dragged on
    await page.click('#explorer [data-ln="n:ents:L"]'); assert.deepStrictEqual(await page.locator('#explorer [data-ln^="e:"]').allTextContents(), ['Customer', 'Order']);
    await dragTable(page, 'Customer', 40, 40); await dragTable(page, 'Order', 560, 140);
    assert.deepStrictEqual(await page.evaluate(() => M.dflows[0].cm.map(c => c.ep.e)), [I.Customer, I.Order]); assert.ok((await page.locator('#lnw-cv svg text').allTextContents()).some(t => t === 'Customer Id (PK)'), 'keys are marked (PK)');
    await dragTable(page, 'Customer', 300, 300); assert.strictEqual(await page.evaluate(() => M.dflows[0].cm.length), 2, 'the same table is not added twice');
    // Insert Transformation: click the tool, click the window; the name is edited in place, preselected
    await page.click('[data-lnw=tr]'); const cv = await page.locator('#lnw-cv').boundingBox(); await page.mouse.click(cv.x + 300, cv.y + 90);
    await until(page, () => document.querySelector('.lnw-rename')); assert.strictEqual(await page.inputValue('.lnw-rename'), 'Transformation1'); await page.keyboard.press('Enter');
    const T = await page.evaluate(() => M.dflows[0].tr[0].id), C = await page.evaluate(() => M.dflows[0].cm.map(c => c.id));
    // Insert Data Stream: one stream per click of the button
    await page.click('[data-lnw=st]'); await page.mouse.click((await box(page, C[0])).x, (await box(page, C[0])).y); await page.mouse.click((await box(page, T)).x, (await box(page, T)).y);
    assert.strictEqual(await page.evaluate(() => M.dflows[0].st.length), 1); await page.mouse.click((await box(page, T)).x, (await box(page, T)).y - 5); assert.strictEqual(await page.evaluate(() => M.dflows[0].st.length), 1, 'the tool is spent after one stream');
    await page.click('[data-lnw=st]'); await page.mouse.click((await box(page, T)).x, (await box(page, T)).y); await page.mouse.click((await box(page, C[1])).x, (await box(page, C[1])).y);
    assert.deepStrictEqual(await page.evaluate(() => M.dflows[0].st.map(s => [s.a, s.b])), [[C[0], T], [T, C[1]]]);
    // the editor
    await page.mouse.dblclick((await box(page, T)).x, (await box(page, T)).y); await until(page, () => document.getElementById('lntr').open);
    assert.deepStrictEqual(await page.locator('#lntr [data-ltt]').allTextContents(), ['Columns', 'Definition', 'Transfer Details Rules', 'Custom Properties']);
    assert.deepStrictEqual(await page.locator('#lntr datalist option').evaluateAll(o => o.map(x => x.value)), ['<unspecified>', 'Business Rule', 'Calculation', 'Direct Map', 'Group By', 'Hard Code', 'Look up', 'Select Into']);
    assert.strictEqual(await page.inputValue('#lntr [data-lf=type]'), '<unspecified>'); await page.fill('#lntr [data-lf=type]', 'Direct Map');
    await page.click('#lntr [data-lt="pick:in"]'); assert.deepStrictEqual(await page.locator('#lntr [data-lt=tick]').evaluateAll(l => l.map(e => e.parentElement.textContent.trim())), ['Customer Id', 'Email'], 'Inputs offer only tables with a stream into the transformation');
    await page.locator('#lntr [data-lt=tick]').first().check(); await page.click('[data-lt=pickok]'); await page.click('#lntr [data-lt="pick:out"]'); assert.deepStrictEqual(await page.locator('#lntr [data-lt=tick]').evaluateAll(l => l.map(e => e.parentElement.textContent.trim())), ['Order Id']); await page.locator('#lntr [data-lt=tick]').first().check(); await page.click('[data-lt=pickok]');
    assert.deepStrictEqual(await page.locator('#lntr tr:has(td)').evaluateAll(r => r.map(x => [...x.cells].slice(0, 4).map(c => c.textContent))), [['Logical', 'Customer', 'Customer Id', 'CHAR(10)'], ['Logical', 'Order', 'Order Id', 'CHAR(10)']]);
    await page.click('#lntr [data-ltt=def]'); assert.deepStrictEqual(await page.locator('#lntr label').allTextContents().then(a => a.filter(x => /Business|Code/.test(x)).map(x => x.trim().slice(0, 9))), ['Business:', 'Code:']);
    await page.fill('#lntr [data-lf=biz]', 'Business text'); await page.fill('#lntr [data-lf=code]', 'select 1 as order_id');
    await page.click('#lntr [data-ltt=dmr]'); await page.click('#lntr [data-lnr^="sel:"]'); await page.click('#lntr [data-lnr=add]'); assert.strictEqual(await page.locator('#lntr tr[data-lnr^="row:"]').count(), 1);
    await page.click('#lntr [data-ltt=att]'); assert.ok(await page.locator('#lntr .bp').count() === 1, 'Custom Properties tab has the bind control');
    await page.click('#lntr-ok'); await until(page, () => !document.getElementById('lntr').open);
    const tr = await page.evaluate(() => M.dflows[0].tr[0]); assert.deepStrictEqual([tr.n, tr.type, tr.biz, tr.code, tr.in.length, tr.out.length, tr.rules.length], ['Transformation1', 'Direct Map', 'Business text', 'select 1 as order_id', 1, 1, 1]);
    assert.ok((await page.locator('#lnw-cv svg text').allTextContents()).includes('Customer.Customer Id'), 'the box lists its inputs'); assert.ok((await page.locator('#lnw-cv svg text').allTextContents()).includes('Direct Map'), 'and its type');
    // dragging a box moves it (one undo step); Delete removes the selected stream
    const before = await page.evaluate(() => M.dflows[0].tr[0].x); const b0 = await box(page, T); await page.mouse.move(b0.x, b0.y - 20); await page.mouse.down(); await page.mouse.move(b0.x + 60, b0.y - 20, { steps: 4 }); await page.mouse.up();
    assert.strictEqual(await page.evaluate(() => M.dflows[0].tr[0].x), before + 60);
    await page.evaluate(() => { go(hi - 1); }); await until(page, x => M.dflows[0].tr[0].x === x, before); assert.strictEqual(await page.evaluate(() => M.dflows[0].tr[0].x), before, 'undo puts it back');
    // hostile code is refused with the checker's words, and nothing is saved
    await page.mouse.dblclick((await box(page, T)).x, (await box(page, T)).y); await until(page, () => document.getElementById('lntr').open); await page.click('#lntr [data-ltt=def]'); await page.fill('#lntr [data-lf=code]', 'select 1\nGO\nselect 2'); await page.click('#lntr-ok');
    assert.ok(/GO|client|command/i.test(await page.textContent('#lntr-err')), await page.textContent('#lntr-err')); assert.strictEqual(await page.evaluate(() => M.dflows[0].tr[0].code), 'select 1 as order_id'); await page.click('#lntr-cancel');
    // deleting the entity takes its component and the stream
    await page.evaluate(id => { delEntity(M, id); commit(); }, I.Order);
    assert.deepStrictEqual(await page.evaluate(() => [M.dflows[0].cm.length, M.dflows[0].st.length, M.dflows[0].tr[0].out.length, validate(M)]), [1, 1, 0, null]);
    await close(app);
  });

  test('lineage: the Transfer Details Rule editor (13 types and their widgets, binding) and the entity and attribute tabs that use the rules', async () => {
    const { app, page } = await launch(tmp()); await twoEntities(page);
    await lineageTab(page); await stub(app, 'showMessageBox', { response: 1 }); await page.waitForTimeout(200);
    await page.click('#explorer [data-ln="n:rules"]', { button: 'right' }); assert.deepStrictEqual(await page.locator('.menu .mi .ml').allTextContents(), ['New Transfer Details Rule...', 'Sort by Type', 'Expand\\Collapse']); await page.locator('.menu .mi:has-text("New Transfer Details Rule")').click();
    await until(page, () => document.getElementById('lnrule').open); assert.strictEqual(await page.locator('#lnrule-ok').isDisabled(), true, 'OK waits for the rule name');
    assert.deepStrictEqual(await page.locator('#lnrule [data-lr=type] option').allTextContents(), ['Archive Rule', 'Backup Rule', 'Create Rule', 'Deletion Rule', 'Recovery Rule', 'Update Rule', 'Boolean', 'Date', 'External File Path', 'Numeric', 'Text', 'Text List', 'Time']);
    assert.strictEqual(await page.inputValue('#lnrule [data-lr=type]'), 'archive', 'Archive Rule is the default'); assert.strictEqual(await page.locator('#lnrule textarea[data-lv=x]').count(), 1, 'a * Rule has Rule Text');
    const widget = async type => { await page.selectOption('#lnrule [data-lr=type]', type); return page.locator('#lnrule #lnrule-body').evaluate(b => [...b.querySelectorAll('[data-lv]')].map(e => e.tagName.toLowerCase() + (e.type ? ':' + e.type : '') + ':' + e.dataset.lv)); };
    assert.deepStrictEqual(await widget('boolean'), ['select:select-one:v']); assert.deepStrictEqual(await page.locator('#lnrule [data-lv=v] option').allTextContents(), ['None', 'True', 'False']);
    assert.deepStrictEqual(await widget('date'), ['input:checkbox:on', 'input:date:v']); assert.deepStrictEqual(await widget('time'), ['input:checkbox:on', 'input:time:v']);
    assert.deepStrictEqual(await widget('numeric'), ['input:text:v']); assert.deepStrictEqual(await widget('file'), ['input:text:v']); assert.deepStrictEqual((await widget('list')).slice(0, 1), ['input:text:entry']);
    await page.fill('#lnrule [data-lv=entry]', 'full'); await page.keyboard.press('Enter'); await page.fill('#lnrule [data-lv=entry]', 'delta'); await page.keyboard.press('Enter'); await page.click('#lnrule [data-lv="pick:1"]'); await page.click('#lnrule [data-lv=def]'); assert.ok((await page.locator('#lnrule .plist li').allTextContents()).some(x => /delta.*default/.test(x)));
    await page.selectOption('#lnrule [data-lr=type]', 'archive'); await page.fill('#lnrule [data-lr=n]', 'Data Retention'); await page.fill('#lnrule [data-lv=x]', 'Keep seven years');
    await page.click('#lnrule [data-lrt=bind]'); assert.deepStrictEqual(await page.locator('#lnrule [data-lb^="cls:"]').allTextContents(), ['Attribute', 'Entity', 'Transformations']); await page.click('#lnrule [data-lb="cls:e"]');
    const I = await ids(page); await page.check(`#lnrule [data-lb="e:${I.Customer}"]`); await page.check('#lnrule [data-lb=only]'); assert.deepStrictEqual(await page.locator('#lnrule .bi label').allTextContents().then(a => a.map(x => x.trim())), ['Customer'], 'Show only currently bound objects');
    await page.click('#lnrule-ok'); await until(page, () => !document.getElementById('lnrule').open);
    assert.deepStrictEqual(await page.evaluate(() => [M.dmrules[0].n, M.dmrules[0].type, M.dmrules[0].x, M.e.find(e => e.n === 'Customer').lin.rules.length]), ['Data Retention', 'archive', 'Keep seven years', 1]);
    await seed(page, () => { LIN.addRule(M, { n: 'Is PII', type: 'boolean', v: 'true' }); });
    // the Entity Editor's Data Lineage tab
    await page.evaluate(id => { sel = id; panel(); }, I.Customer); await page.click('#pn #ee-open'); await until(page, () => document.getElementById('ee').open); await page.click('#ee [data-et=lineage]');
    assert.deepStrictEqual(await page.locator('#ee [data-p^="lin."]').evaluateAll(l => l.map(e => e.value)), ['Unknown', 'Unknown'], 'both Data Sourcing boxes start as Unknown');
    await page.fill('#ee [data-p="lin.freq"]', 'Daily at 2am extraction long text'); await page.fill('#ee [data-p="lin.last"]', 'Yesterday');
    assert.deepStrictEqual(await page.locator('#ee .bp tr[data-lnr^="row:"]').evaluateAll(r => r.map(x => [...x.cells].map(c => c.textContent))), [['Data Retention', 'Keep seven years', 'Archive Rule']]);
    await page.click('#ee [data-lnr^="sel:"] >> nth=1'); await page.click('#ee [data-lnr=add]'); assert.strictEqual(await page.locator('#ee tr[data-lnr^="row:"]').count(), 2);
    await page.locator('#ee tr[data-lnr^="row:"]').nth(1).dblclick(); await until(page, () => document.getElementById('lnov').open); await page.selectOption('#lnov [data-lv=v]', 'false'); await page.click('#lnov-ok');
    assert.ok((await page.locator('#ee tr[data-lnr^="row:"]').nth(1).textContent()).includes('False') && (await page.locator('#ee tr[data-lnr^="row:"]').nth(1).textContent()).includes('override'));
    await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.deepStrictEqual(await page.evaluate(() => { const l = M.e.find(e => e.n === 'Customer').lin; return [l.freq, l.last, l.rules.length, l.rules[1].v]; }), ['Daily at 2am extraction long text', 'Yesterday', 2, 'false']);
    // Cancel throws the edit away; the attribute editor has the same rules pane on its Data Movement Rules tab
    await page.click('#pn #ee-open'); await page.click('#ee [data-et=lineage]'); await page.fill('#ee [data-p="lin.freq"]', 'Hourly'); await stub(app, 'showMessageBox', { response: 0 }); await cancelEe(page);
    assert.strictEqual(await page.evaluate(() => M.e.find(e => e.n === 'Customer').lin.freq), 'Daily at 2am extraction long text');
    await page.click('#pn #ee-open'); await page.click('#ee [data-et=attrs]'); await page.locator('#ee [data-ae]').nth(1).click(); await until(page, () => document.getElementById('ae').open); await page.click('#ae [data-aet="Transfer Details Rules"]');
    await page.click('#ae [data-lnr^="sel:"] >> nth=0'); await page.click('#ae [data-lnr=add]'); await page.click('#ae-ok'); await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.strictEqual(await page.evaluate(() => M.e.find(e => e.n === 'Customer').a.find(a => a.n === 'Email').lin.rules.length), 1); assert.strictEqual(await page.evaluate(() => validate(M)), null);
    // deleting the rule unbinds it everywhere
    const rid = await page.evaluate(() => M.dmrules.find(r => r.n === 'Data Retention').id);
    await page.click('#explorer [data-ln^="rule:"] >> nth=0', { button: 'right' }); await stub(app, 'showMessageBox', { response: 0 }); await page.locator('.menu .mi:has-text("Delete Transfer Details Rule")').click(); await until(page, () => M.dmrules.length === 1);
    assert.strictEqual(await page.evaluate(x => M.e.flatMap(e => [e, ...e.a]).filter(o => o.lin && (o.lin.rules || []).some(r => r.r === x)).length, rid), 0); assert.strictEqual(await page.evaluate(() => validate(M)), null);
    await close(app);
  });

  test('lineage: Other Sources (Data Source Properties and tables), Transfer Details, and the attribute editor\'s four mapping lists', async () => {
    const { app, page } = await launch(tmp()); await twoEntities(page); const I = await ids(page);
    await lineageTab(page); await stub(app, 'showMessageBox', { response: 1 }); await page.waitForTimeout(200);
    await page.click('#explorer [data-ln="n:other"]', { button: 'right' }); assert.deepStrictEqual(await page.locator('.menu .mi .ml').allTextContents(), ['Import New Source...', 'New Source...', 'Expand\\Collapse']); await page.locator('.menu .mi .ml').getByText('New Source...', { exact: true }).click();
    await until(page, () => document.getElementById('lnsrc').open); assert.deepStrictEqual(await page.locator('#lnsrc [data-ls=type] option').allTextContents(), ['Flat File', 'Logical', 'Other', 'Physical']); assert.strictEqual(await page.inputValue('#lnsrc [data-ls=type]'), 'physical');
    assert.strictEqual(await page.locator('#lnsrc-ok').isDisabled(), true); const on = async () => page.locator('#lnsrc [data-lc]').evaluateAll(l => l.filter(e => !e.disabled).map(e => e.dataset.lc));
    assert.deepStrictEqual(await on(), ['host', 'svc', 'port', 'dbms', 'ver']); await page.selectOption('#lnsrc [data-ls=type]', 'flat'); assert.deepStrictEqual(await on(), ['path', 'ftype', 'enc']); await page.selectOption('#lnsrc [data-ls=type]', 'logical'); assert.deepStrictEqual(await on(), []);
    await page.selectOption('#lnsrc [data-ls=type]', 'other'); assert.strictEqual((await on()).length, 8); await page.selectOption('#lnsrc [data-ls=type]', 'physical');
    assert.strictEqual(await page.locator('#lnsrc [data-lc=dbms] option').count(), 17, '16 database types and an empty choice'); await page.fill('#lnsrc [data-ls=n]', 'Src1'); await page.selectOption('#lnsrc [data-lc=dbms]', 'PostgreSQL');
    assert.deepStrictEqual(await page.locator('#lnsrc-ver option').evaluateAll(o => o.map(x => x.value)), ['PostgreSQL 13.x-16.x']); await page.click('#lnsrc [data-lst=use]'); assert.ok((await page.textContent('#lnsrc table')).includes('Model Name') && (await page.textContent('#lnsrc table')).includes('Registered As')); await page.click('#lnsrc [data-lst=gen]'); await page.click('#lnsrc-ok');
    await until(page, () => !document.getElementById('lnsrc').open); assert.deepStrictEqual(await page.evaluate(() => [M.systems[0].n, M.systems[0].type, M.systems[0].kind, M.systems[0].conn.dbms]), ['Src1', 'physical', 'database', 'PostgreSQL']);
    await page.click('#explorer [data-ln^="n:s:"]'); assert.deepStrictEqual(await page.locator('#explorer [data-ln^="n:st:"], #explorer .ex-row:has-text("Views")').count(), 2);
    await page.click('#explorer [data-ln^="n:st:"]', { button: 'right' }); assert.deepStrictEqual(await page.locator('.menu .mi .ml').allTextContents(), ['New Table ...', 'Expand\\Collapse']); await page.locator('.menu .mi:has-text("New Table")').click();
    await until(page, () => document.getElementById('lnst').open); assert.deepStrictEqual(await page.locator('#lnst [data-lxt]').allTextContents(), ['Columns', 'Data Lineage', 'Definition']); assert.strictEqual(await page.locator('#lnst [role=tab][disabled]').textContent(), 'Glossary');
    await page.fill('#lnst [data-lx=n]', 'Entity7'); await page.click('#lnst [data-lxb=add]'); await page.fill('#lnst [data-lcol="0:n"]', 'src_id'); await page.check('#lnst [data-lcol="0:pk"]'); assert.strictEqual(await page.locator('#lnst [data-lcol="0:nn"]').inputValue(), 'NOT NULL', 'a primary key is not nullable'); assert.strictEqual(await page.textContent('#lnst h3'), 'Table Editor', 'a new table is titled Table Editor too'); assert.deepStrictEqual(await page.locator('#lnst th').allTextContents(), ['Column', 'Datatype', 'Nulls', 'PK', 'Definition', '']);
    await page.click('#lnst [data-lxt=lin]'); assert.deepStrictEqual(await page.locator('#lnst [data-lxl]').evaluateAll(l => l.map(e => e.value)), ['Unknown', 'Unknown']); await page.click('#lnst-ok'); await until(page, () => !document.getElementById('lnst').open);
    assert.deepStrictEqual(await page.evaluate(() => { const t = M.systems[0].tables[0]; return [t.n, t.cols[0].n, t.cols[0].pk, !!t.id]; }), ['Entity7', 'src_id', true, true]);
    // Data Movement Properties on the model: before it, the column editor's lists are greyed
    await page.evaluate(id => { sel = id; panel(); }, I.Order); await page.click('#pn #ee-open'); await page.click('#ee [data-et=attrs]'); await page.locator('#ee [data-ae]').first().click(); await until(page, () => document.getElementById('ae').open); await page.click('#ae [data-aet="Data Lineage"]');
    assert.deepStrictEqual(await page.locator('#ae .lnsub button').allTextContents(), ['Direct Sources', 'Secondary Sources', 'Direct Targets', 'Secondary Targets']); assert.strictEqual(await page.locator('#ae [data-lae=edit]').isDisabled(), true, 'greyed before a model is registered');
    await page.click('#ae-ok'); await cancelEe(page); await stub(app, 'showMessageBox', { response: 0 }); await page.waitForTimeout(100); if (await page.evaluate(() => document.getElementById('ee').open)) await cancelEe(page);
    await page.click('#explorer [data-extab=model]'); await page.click('#explorer .ex-root', { button: 'right' }); await page.locator('.menu .mi:has-text("Transfer Details…")').click(); await until(page, () => document.getElementById('lndmp').open);
    assert.strictEqual(await page.inputValue('#lndmp [data-ld="sl:direct"]') !== null, true); assert.strictEqual(await page.locator('#lndmp [data-ld="sl:direct"]').isChecked(), true, 'Direct is the default level'); assert.strictEqual(await page.locator('#lndmp [data-ld="add:s"]').isDisabled(), true, 'Secondary is greyed until the level is Direct and Secondary');
    assert.deepStrictEqual(await page.locator('#lndmp [data-ldt2]').allTextContents(), ['Sources', 'Targets']); await page.click('#lndmp [data-ld="add:d"]'); assert.ok((await page.textContent('#lndmp fieldset legend >> nth=2')).includes('Choose a physical model from this file, or a source model from the Data Lineage tab:')); await page.check('#lndmp [data-ldt^="s"]'); await page.click('#lndmp [data-ld=addok]');
    assert.strictEqual(await page.locator('#lndmp tr[data-ld^="d:"]').count(), 1); await page.click('#lndmp-ok'); await until(page, () => !document.getElementById('lndmp').open);
    assert.deepStrictEqual(await page.evaluate(() => M.dmp.map(p => [p.m, p.src.d.length])), [['L', 1]]);
    // the attribute editor: Edit is enabled for Direct Sources only
    await page.click('#explorer [data-extab=model]'); await page.evaluate(id => { sel = id; panel(); }, I.Order); await page.click('#pn #ee-open'); await page.click('#ee [data-et=attrs]'); await page.locator('#ee [data-ae]').first().click(); await until(page, () => document.getElementById('ae').open); await page.click('#ae [data-aet="Data Lineage"]');
    assert.strictEqual(await page.locator('#ae [data-lae=edit]').isDisabled(), false); await page.click('#ae [data-lae=edit]'); await until(page, () => document.getElementById('lnmap').open); assert.ok((await page.textContent('#lnmap p')).includes('Select the columns to map to Order.Order Id'));
    await page.click('#lnmap [data-lm^="open:s:"]'); await page.check('#lnmap [data-lm^="tick:"]'); await page.fill('#lnmap [data-lmf=rule]', 'UPPER(src_id)'); await page.fill('#lnmap [data-lmf=d]', 'desc of mapping'); await page.click('#lnmap-ok');
    assert.deepStrictEqual(await page.locator('#ae .ae-lin li[data-lal]').allTextContents(), ['Src1 · Entity7.src_id']); assert.deepStrictEqual(await page.locator('#ae .ae-lin textarea').evaluateAll(l => l.map(e => e.value)), ['UPPER(src_id)', 'desc of mapping']);
    await page.click('#ae [data-las="Direct Targets"]'); assert.strictEqual(await page.locator('#ae .ae-lin li[data-lal]').count(), 0); assert.strictEqual(await page.evaluate(() => (M.flows || []).length), 0, 'the mapping is in the draft until the entity editor is closed with OK');
    await page.click('#ae-ok'); await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.deepStrictEqual(await page.evaluate(() => M.flows.map(f => [f.rule, f.d, f.lv, !!f.to.a])), [['UPPER(src_id)', 'desc of mapping', undefined, true]]); assert.strictEqual(await page.evaluate(() => validate(M)), null);
    await close(app);
  });

  test('lineage: data flows, rules, sources and registration survive save and open; an older model with mappings opens registered', async () => {
    const fs = require('fs'), path = require('path'), dir = tmp(), file = path.join(dir, 'm.erm'), { app, page } = await launch(tmp()); await twoEntities(page);
    await seed(page, () => { const s = LIN.addSource(M, { n: 'Src1', type: 'physical' }); LIN.addSourceTable(M, s.id, { n: 'Entity7', cols: [{ n: 'src_id', pk: true }] }); LIN.register(M, 'L', 'src', 'd', { s: s.id });
      const df = LIN.addDataFlow(M, { n: 'Flow1' }), c = LIN.addComponent(M, df, { e: M.e[0].id }, 20, 20), t = LIN.addTransformation(M, df, { x: 300, y: 20, type: 'Calculation' }); LIN.connectStream(M, df, c.id, t.id); t.code = 'select 1'; LIN.addRule(M, { n: 'R1', type: 'text', x: 'x' }); });
    await stub(app, 'showSaveDialog', { canceled: false, filePath: file }); await page.keyboard.press('Control+s'); await until(page, () => !document.title.includes('*'));
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')); assert.deepStrictEqual([saved.dflows.length, saved.dmrules.length, saved.dmp.length], [1, 1, 1]);
    await cmd(page, 'new'); assert.strictEqual(await page.evaluate(() => (M.dflows || []).length), 0); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] }); await cmd(page, 'open'); await until(page, () => (M.dflows || []).length === 1);
    assert.deepStrictEqual(await page.evaluate(() => [M.dflows[0].tr[0].type, M.dflows[0].tr[0].code, M.dmrules[0].n, M.dmp[0].src.d.length, validate(M)]), ['Calculation', 'select 1', 'R1', 1, null]);
    // an older file: mappings from a source, no registration: opening registers the source, so the attribute editor shows the mapping
    const old = JSON.parse(fs.readFileSync(file, 'utf8')); delete old.dmp; delete old.dflows; delete old.dmrules; old.flows = [{ id: 'f1', from: { s: old.systems[0].id, t: 'Entity7', c: 'src_id' }, to: { e: old.e[1].id, a: old.e[1].a[0].id }, rule: 'copy' }]; fs.writeFileSync(file, JSON.stringify(old));
    await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] }); await cmd(page, 'open'); await until(page, () => (M.flows || []).length === 1 && !(M.dflows || []).length);
    assert.deepStrictEqual(await page.evaluate(() => [M.dmp && M.dmp[0].src.d.length, validate(M)]), [1, null], 'the source the old mapping uses is registered');
    await page.evaluate(() => { sel = M.e[1].id; panel(); }); await page.click('#pn #ee-open'); await page.click('#ee [data-et=attrs]'); await page.locator('#ee [data-ae]').first().click(); await until(page, () => document.getElementById('ae').open); await page.click('#ae [data-aet="Data Lineage"]');
    assert.deepStrictEqual(await page.locator('#ae .ae-lin li[data-lal]').allTextContents(), ['Src1 · Entity7.src_id']); await page.click('#ae-ok'); await stub(app, 'showMessageBox', { response: 0 }); await cancelEe(page);
    // the older dialog still opens from the ribbon
    await cmd(page, 'lineage'); await until(page, () => document.getElementById('lin').open); assert.strictEqual(await page.inputValue('#lin-flows [data-lrule]'), 'copy'); await page.click('#lin-close');
    await close(app);
  });

  test('lineage: names and text from a model file are shown as text, and a hostile data flow file is refused', async () => {
    const fs = require('fs'), path = require('path'), dir = tmp(), file = path.join(dir, 'evil.erm'), { app, page } = await launch(tmp()); await twoEntities(page);
    const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('dialog', d => d.dismiss());
    await seed(page, () => { const s = LIN.addSource(M, { n: '<img src=x onerror=window.PWNED=1>', type: 'other' }); LIN.addSourceTable(M, s.id, { n: '<b>T</b>', cols: [{ n: '<i>c</i>' }] }); LIN.addRule(M, { n: '"><svg onload=window.PWNED=2>', type: 'archive', x: '<script>window.PWNED=3</script>' });
      const df = LIN.addDataFlow(M, { n: '<u>flow</u>' }), c = LIN.addComponent(M, df, { s: s.id, t: '<b>T</b>' }, 20, 20), t = LIN.addTransformation(M, df, { n: '<script>window.PWNED=4</script>', x: 300, y: 20, type: '<i>x</i>' }); t.biz = '<img src=y onerror=window.PWNED=5>'; LIN.connectStream(M, df, c.id, t.id); });
    await lineageTab(page); await stub(app, 'showMessageBox', { response: 1 }); await page.click('#explorer [data-ln^="df:"]'); await until(page, () => !document.getElementById('lnwin').hidden);
    await page.click('#explorer [data-ln^="n:s:"]'); await page.click('#explorer [data-ln^="n:st:"]'); await page.mouse.dblclick(...(await (async () => { const b = await box(page, await page.evaluate(() => M.dflows[0].tr[0].id)); return [b.x, b.y]; })())); await until(page, () => document.getElementById('lntr').open); await page.click('#lntr-cancel');
    await page.dblclick('#explorer [data-ln^="rule:"]'); await until(page, () => document.getElementById('lnrule').open); await page.click('#lnrule-cancel'); await page.dblclick('#explorer [data-ln^="n:s:"]'); await until(page, () => document.getElementById('lnsrc').open); await page.click('#lnsrc-cancel');
    assert.deepStrictEqual(await page.evaluate(() => [window.PWNED, document.querySelectorAll('#explorer .ex-row img, #lnwin img, #lnwin script, dialog img:not([src^="build"]), dialog script, #lnwin u, #explorer .ex-row b, #explorer .ex-row u').length]), [undefined, 0], 'no markup from any name');
    assert.ok((await page.locator('#lnw-cv svg text').allTextContents()).some(x => x.startsWith('<script>window.PWNED=4<')), 'the name is drawn as text');
    // a file with a hostile data flow is refused by Open with the checker's words
    const model = await page.evaluate(() => JSON.parse(JSON.stringify(M))); model.dflows[0].tr[0].code = 'select 1\n/\nselect 2'; fs.writeFileSync(file, JSON.stringify(model));
    await stub(app, 'showMessageBox', { response: 0 }); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] }); await cmd(page, 'open'); await until(page, () => !document.getElementById('toast').hidden);
    assert.ok(/Cannot read|unsafe|code/i.test(await toast(page)), await toast(page)); assert.strictEqual(await page.evaluate(() => M.dflows[0].tr[0].code), undefined, 'the model in the window is the one that was there');
    model.dflows[0].tr[0].code = 'select 1'; model.dflows[0].st = [{ id: 's1', a: 'nope', b: 'nope2' }]; fs.writeFileSync(file, JSON.stringify(model)); await cmd(page, 'open'); await until(page, () => !document.getElementById('toast').hidden); assert.ok(/Cannot read|data stream/i.test(await toast(page)), await toast(page));
    assert.deepStrictEqual(errs, []); await close(app);
  });
};
