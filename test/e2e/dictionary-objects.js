// Dictionary follow-up: the Utility's Freeze and word separator, the Domain Editor's Synchronize box,
// Name Synchronization and Cancel, Comments on dictionary objects, View Bindings, domain drag questions and drop on an entity.
const assert = require('assert');
const { launch, stub, tmp, until } = require('../helpers');

module.exports = test => {
  const close = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
  const seed = (page, fn) => page.evaluate(`(${fn})(); commit(); panel(); draw(); SH.exRender();`);
  const dict = page => page.click('#explorer [data-extab=dict]');
  const open = page => until(page, () => document.getElementById('dd').open);
  const gone = page => until(page, () => !document.getElementById('dd').open);
  const off = (page, loc) => page.locator(loc).first().evaluate(el => el.classList.contains('off') || el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true');

  test('dictionary objects: the Utility keeps a word space, Freeze stops the run, ticking an entity ticks only that entity, Cancel asks', async () => {
    const { app, page } = await launch(tmp());
    await seed(page, () => { M.nsts = [NSTD.newTemplate({ id: 'nt', n: 'Std', abbr: [{ l: 'Customer', p: 'CUST', pri: 'primary' }] })]; M.e.push({ id: 'ec', n: 'Customer', x: 0, y: 0, a: [{ id: 'a1', n: 'Customer Id', t: 'CHAR(10)', pk: true }, { id: 'a2', n: 'Cust', t: 'CHAR(5)' }] }); });
    await page.evaluate(() => CMDS.nstUtility()); await open(page);
    await page.selectOption('#dd [data-nsu=tpl]', 'nt'); await page.click('#dd [data-nsu="src:logical"]'); await page.click('#dd [data-nsu="dst:physical"]'); await page.click('#dd [data-dt=Output]');
    assert.deepStrictEqual(await page.locator('#dd tr.nsu-fold').allTextContents(), ['Logical > Entities', 'Attributes', 'Keys'], 'the Output tab is a tree: Logical > Entities > entity > Attributes / Keys');
    await page.click('#dd [data-nsu="tick:Entity:ec"]');
    assert.deepStrictEqual(await page.locator('#dd [data-nsu^="tick:Attribute"], #dd [data-nsu^="tick:Key"]').evaluateAll(l => l.map(i => i.checked)), [false, false, false], 'ticking an entity ticks only that entity');
    assert.strictEqual(await page.locator('#dd [data-nsu="frz:ec#pk"]').count(), 1, 'a key row has a Freeze box'); const tail = await page.locator('#dd .nsu-tree tr:last-child td:first-child').textContent(); assert.ok(/Relationships/.test(tail) && /Views/.test(await page.locator('#dd .nsu-tree').innerText()), 'the tree ends with a Views folder and a Relationships folder: ' + tail);
    for (const k of ['Attribute:a1', 'Attribute:a2', 'Key:ec#pk']) await page.click(`#dd [data-nsu="tick:${k}"]`);
    await page.click('#dd [data-nsu="frz:ec"]');
    assert.strictEqual(await page.locator('#dd [data-nsu="tick:Entity:ec"]').isChecked(), false, 'Freeze clears the entity\'s own box'); assert.strictEqual(await page.locator('#dd [data-nsu="tick:Entity:ec"]').isDisabled(), true, 'and greys it');
    await page.click('#dd [data-nsu=run]');
    assert.deepStrictEqual(await page.locator('#dd [data-tr]').allTextContents(), ['', 'CUST Id', 'Cust', 'PK1'], 'the frozen entity is left alone, its attributes are translated and keep the word space; its key row (Keys folder) is listed and, with no Index rule in the template, unchanged');
    await page.click('#dd [data-nsu="frz:ec"]'); await page.click('#dd [data-nsu="tick:Entity:ec"]'); await page.click('#dd [data-nsu=run]');
    assert.strictEqual((await page.locator('#dd [data-tr]').allTextContents())[0], 'CUST', 'unfrozen and ticked, the entity is translated');
    await stub(app, 'showMessageBox', { response: 1 }); await page.click('#dd-cancel'); assert.strictEqual(await page.evaluate(() => document.getElementById('dd').open), true, 'Cancel asks "Are you sure you want to cancel?" and No keeps it open');
    await page.click('#dd-ok'); await gone(page);
    assert.deepStrictEqual(await page.evaluate(() => [M.e[0].pn, M.e[0].a[0].pn || null]), ['CUST', 'CUST Id']);
    await close(app);
  });

  test('dictionary objects: the Domain Editor Synchronize box copies the names, a renamed Attribute Name renames the bound attribute, Cancel asks Ignore changes?', async () => {
    const { app, page } = await launch(tmp()); await dict(page);
    await seed(page, () => { const d = DDO.add(M, 'domain', { n: 'Customer', an: 'Cust', cn: 'Cust' }); M.e.push({ id: 'ec', n: 'Customer', x: 0, y: 0, a: [{ id: 'a1', n: 'Cust', dom: d.id, pk: false }] }); });
    await page.dblclick('#explorer [data-dd^="domain:"]'); await open(page);
    await page.fill('#dd [data-d=an]', 'Kust'); await stub(app, 'showMessageBox', { response: 1 }); await page.click('#dd-cancel');
    assert.strictEqual(await page.evaluate(() => document.getElementById('dd').open), true, 'a changed Domain Editor asks first, and No keeps it open');
    await page.click('#dd [data-d=_sync]'); await page.fill('#dd [data-d=n]', 'Cust2');
    assert.deepStrictEqual(await page.evaluate(() => [...document.querySelectorAll('#dd-head [data-d]')].filter(i => ['an', 'cn'].includes(i.dataset.d)).map(i => [i.value, i.disabled])), [['Cust2', true], ['Cust2', true]], 'ticked: both names follow the Domain Name and are greyed');
    await page.click('#dd [data-d=_sync]'); await page.fill('#dd [data-d=n]', 'Customer'); assert.strictEqual(await page.inputValue('#dd [data-d=an]'), 'Cust2', 'unticked: they stay');
    await page.fill('#dd [data-d=an]', 'Kust'); await page.click('#dd-ok'); await gone(page);
    assert.deepStrictEqual(await page.evaluate(() => [M.domains[0].an, M.e[0].a[0].n]), ['Kust', 'Kust'], 'Partial Sync: the bound attribute is renamed');
    await page.dblclick('#explorer [data-dd^="domain:"]'); await open(page); await page.click('#dd [data-dt="Override Controls"]'); await page.click('#dd [data-d="oc.an"][data-rv=never]');
    await page.fill('#dd [data-d=an]', 'Zust'); await page.click('#dd [data-dt=Datatype]').catch(() => {}); await page.click('#dd-ok'); await gone(page);
    assert.deepStrictEqual(await page.evaluate(() => [M.domains[0].an, M.e[0].a[0].n]), ['Zust', 'Kust'], 'Never Sync leaves it');
    await page.dblclick('#explorer [data-dd^="domain:"]'); await open(page); await stub(app, 'showMessageBox', { response: 0 }); await page.click('#dd-cancel'); await gone(page); // unchanged: nothing is asked (and Yes would close anyway)
    await close(app);
  });

  test('dictionary objects: menus (folders first, New ..., greyed Expand, folder and security type items), Comments on a dictionary object, View Bindings', async () => {
    const { app, page } = await launch(tmp()); await dict(page);
    await seed(page, () => { DDO.add(M, 'domain', { n: 'D0', an: 'a', cn: 'c' }); DDO.add(M, 'folder', { n: 'F1' }); const d = DDO.add(M, 'default', { n: 'X1', x: '0' }); DDO.add(M, 'default', { n: 'Never', x: '1' }); DDO.genSecurity(M); M.e.push({ id: 'ec', n: 'Customer', x: 0, y: 0, a: [{ id: 'a1', n: 'Customer Id', t: 'CHAR(10)', pk: true, df: d.id }] }); });
    assert.deepStrictEqual(await page.locator('#explorer [data-dd^="folder:"], #explorer [data-dd^="domain:"]').evaluateAll(l => l.map(e => e.dataset.dd.split(':')[0])), ['folder', 'domain'], 'folders before domains');
    await page.click('#explorer [data-ddn=rules]', { button: 'right' }); assert.strictEqual(await off(page, '.menu .mi:has-text("Expand Folder")'), true, 'Expand Folder is greyed on an empty node'); await page.keyboard.press('Escape');
    await page.click('#explorer [data-ddn=refvals]', { button: 'right' }); assert.deepStrictEqual(await page.locator('.menu .mi').allTextContents().then(a => a.map(t => t.trim()).filter(Boolean).slice(0, 1)), ['New Allowed Value ...'], 'Reference Value is Allowed Value here (term-mapping)'); await page.keyboard.press('Escape');
    await page.click('#explorer [data-ddn=main]', { button: 'right' }); assert.deepStrictEqual(await page.locator('.menu .mi').allTextContents().then(a => a.map(t => t.trim())), ['Paste Dictionary Object(s)', 'Collapse Folder'], 'the Main folder menu'); await page.keyboard.press('Escape');
    // the item follows the open state; Collapse Folder on Main hides its folders and then reads Expand Folder
    await page.click('#explorer [data-ddn=main]', { button: 'right' }); await page.locator('.menu .mi:has-text("Collapse Folder")').click(); assert.strictEqual(await page.locator('#explorer [data-ddn]').count(), 1, 'only Main is left');
    await page.click('#explorer [data-ddn=main]', { button: 'right' }); assert.deepStrictEqual(await page.locator('.menu .mi').allTextContents().then(a => a.map(t => t.trim())), ['Paste Dictionary Object(s)', 'Expand Folder']); await page.locator('.menu .mi:has-text("Expand Folder")').click(); assert.ok(await page.locator('#explorer [data-ddn]').count() > 5);
    await page.click('#explorer [data-ddn=domains]', { button: 'right' }); assert.ok(/Collapse Folder/.test(await page.textContent('.menu')) === (await page.evaluate(() => DDO.list(M, 'domain').length > 0)), 'a non-empty open folder offers Collapse Folder'); await page.keyboard.press('Escape');
    // Reusable Procedural Logic: menus
    await page.click('#explorer [data-ddn=logic]', { button: 'right' }); assert.deepStrictEqual(await page.locator('.menu .mi').allTextContents().then(a => a.map(t => t.trim())), ['New Dictionary Object ...', 'Paste Dictionary Object(s)', 'Collapse Folder']); await page.keyboard.press('Escape');
    await page.click('#explorer [data-dd="logic:Reusable TriggersOracle"]', { button: 'right' }); assert.deepStrictEqual(await page.locator('.menu .mi').allTextContents().then(a => a.map(t => t.trim())), ['New Trigger ...', 'Paste Dictionary Object(s)', 'Expand Folder']); await page.keyboard.press('Escape');
    await page.click('#explorer [data-dd="logic:Libraries"]', { button: 'right' }); assert.deepStrictEqual(await page.locator('.menu .mi').allTextContents().then(a => a.map(t => t.trim())), ['New Library ...', 'Paste Dictionary Object(s)', 'Expand Folder']); await page.keyboard.press('Escape');
    await page.click('#explorer [data-dd^="folder:"]', { button: 'right' }); const fm = await page.locator('.menu .mi').allTextContents().then(a => a.map(t => t.trim()));
    assert.deepStrictEqual(fm.slice(0, 4), ['New Domain ...', 'New Domain Folder ...', 'Edit Domain Folder ...', 'Delete Domain Folder ...']); assert.ok(fm.some(t => t.startsWith('Comments...')) && fm.includes('View Domain Folder Bindings'));
    assert.strictEqual(await off(page, '.menu .mi:has-text("View Domain Folder Bindings")'), true, 'greyed'); await page.keyboard.press('Escape');
    await page.click('#explorer [data-dd^="sectype:"]', { button: 'right' }); const sm = await page.locator('.menu .mi').allTextContents().then(a => a.map(t => t.trim())); assert.ok(sm.includes('Edit Security Type...') && sm.includes('Delete Security Type(s)') && sm.includes('View Security Type Bindings'), sm.join('|')); await page.keyboard.press('Escape');
    // Comments on a Default: Add, OK, then Alt+C shows it again
    await page.click('#explorer [data-dd^="default:"]:has-text("X1")', { button: 'right' }); await page.locator('.menu .mi:has-text("Comments...")').click(); await until(page, () => document.getElementById('cm').open);
    assert.strictEqual(await page.locator('#cm-add').isDisabled(), true, 'Add is greyed until text is typed'); assert.strictEqual(await page.locator('#cm-del').isDisabled(), true);
    await page.fill('#cm-text', 'First note'); await page.click('#cm-add'); await page.click('#cm-ok'); await until(page, () => !document.getElementById('cm').open);
    assert.deepStrictEqual(await page.evaluate(() => M.defaults.find(d => d.n === 'X1').cmt.map(c => c.t)), ['First note']); assert.strictEqual(await page.evaluate(() => validate(M)), null);
    assert.strictEqual(await page.evaluate(() => (M.e[0].cmt || []).length), 0, 'the entity (an earlier use of the dialog) is untouched');
    await page.click('#explorer [data-dd^="default:"]:has-text("X1")'); await page.keyboard.press('Alt+c'); await until(page, () => document.getElementById('cm').open);
    assert.deepStrictEqual(await page.locator('#cm-list .cm-t').allTextContents(), ['First note']); await page.click('#cm-all'); await stub(app, 'showMessageBox', { response: 0 }); await page.click('#cm-cancel'); await until(page, () => !document.getElementById('cm').open);
    assert.deepStrictEqual(await page.evaluate(() => M.defaults.find(d => d.n === 'X1').cmt.map(c => c.t)), ['First note'], 'Cancel keeps the list');
    await page.keyboard.press('Alt+c'); await until(page, () => document.getElementById('cm').open); await page.click('#cm-all'); await page.click('#cm-ok'); await until(page, () => !document.getElementById('cm').open);
    assert.strictEqual(await page.evaluate(() => M.defaults.find(d => d.n === 'X1').cmt), undefined, 'Delete All then OK removes them');
    // a dictionary row picked, then an entity clicked on the diagram: Alt+C is the entity's (stale selection), also when the same entity is clicked again
    await page.click('#explorer [data-dd^="default:"]:has-text("X1")'); const eb = await page.locator('#cv g[data-e] rect.box').first().boundingBox();
    await page.mouse.click(eb.x + 10, eb.y + 10); await page.keyboard.press('Alt+c'); await until(page, () => document.getElementById('cm').open); assert.strictEqual(await page.textContent('#cm-t'), 'Comments - Customer', 'the entity, not the dictionary row'); await page.click('#cm-cancel'); await until(page, () => !document.getElementById('cm').open);
    await page.click('#explorer [data-dd^="default:"]:has-text("X1")'); await page.waitForTimeout(700); await page.mouse.click(eb.x + 10, eb.y + 10); await page.waitForTimeout(700); await page.keyboard.press('Alt+c'); await until(page, () => document.getElementById('cm').open); assert.strictEqual(await page.textContent('#cm-t'), 'Comments - Customer', 'the same entity clicked again'); await page.click('#cm-cancel'); await until(page, () => !document.getElementById('cm').open);
    await page.click('#explorer [data-dd^="default:"]:has-text("X1")'); await page.keyboard.press('Alt+c'); await until(page, () => document.getElementById('cm').open); assert.strictEqual(await page.textContent('#cm-t'), 'Comments - X1', 'the dictionary row picked last is the dictionary object'); await page.click('#cm-cancel'); await until(page, () => !document.getElementById('cm').open);
    // View Bindings: bound = a read-only tree; not bound = a message
    await page.click('#explorer [data-dd^="default:"]:has-text("X1")', { button: 'right' }); await page.locator('.menu .mi:has-text("View Default Value Bindings")').click(); await until(page, () => document.getElementById('ddvb').open);
    assert.match(await page.textContent('#ddvb .g4-body'), /These objects are bound to X1\./); assert.deepStrictEqual(await page.locator('#ddvb li').evaluateAll(l => l.map(li => li.firstChild.textContent)), ['Logical', 'Customer', 'Customer Id']); await page.click('#ddvb-close');
    await page.click('#explorer [data-dd^="default:"]:has-text("Never")', { button: 'right' }); await app.evaluate(({ dialog }) => { globalThis.__info = []; dialog.showMessageBox = async (w, o) => { globalThis.__info.push([o.message, o.buttons]); return { response: 0 }; }; });
    await page.locator('.menu .mi:has-text("View Default Value Bindings")').click(); await until(page, () => true); await page.waitForTimeout(300);
    assert.deepStrictEqual(await app.evaluate(() => globalThis.__info), [['Never is not bound to any objects in this diagram.', ['OK']]], 'an information box with OK, no dialog'); assert.strictEqual(await page.evaluate(() => document.getElementById('ddvb') && document.getElementById('ddvb').open), false); assert.strictEqual(await page.evaluate(() => document.getElementById('dd').open), false, 'no editor opens');
    await close(app);
  });

  test('dictionary objects: dragging a domain asks (with a do-not-ask-again box); dropping one on an entity adds a bound attribute', async () => {
    const { app, page } = await launch(tmp()); await dict(page);
    await seed(page, () => { const f = DDO.add(M, 'folder', { n: 'F1' }), ty = DDO.add(M, 'atype', { n: 'Owner' }), at = DDO.add(M, 'att', { ty: ty.id, n: 'Steward', vt: 'text', v: 'x' }); DDO.add(M, 'domain', { n: 'Customer', an: 'Cust', cn: 'Cust', t: 'CHAR(10)' }); DDO.setBound(M, 'att', at.id, 'domain', M.domains[0].id, true); M.e.push({ id: 'ec', n: 'Customer', x: 200, y: 200, a: [{ id: 'a1', n: 'Customer Id', t: 'CHAR(10)', pk: true }] }); });
    await stub(app, 'showMessageBox', { response: 1 });
    await page.dragAndDrop('#explorer [data-dd^="domain:"]', '#explorer [data-dd^="folder:"]');
    await until(page, () => document.getElementById('ask').open); assert.match(await page.textContent('#ask-fields'), /Move the selected domains under domain 'F1'\?/); // a folder target is worded "domain" too
    assert.strictEqual((await page.textContent('#ask-title')).trim(), 'Move Domains'); assert.strictEqual(await page.textContent('#ask-ok'), 'Yes');
    await page.click('#ask-cancel'); await until(page, () => !document.getElementById('ask').open); assert.strictEqual(await page.evaluate(() => !!M.domains[0].fo), false, 'No: nothing moves');
    await page.dragAndDrop('#explorer [data-dd^="domain:"]', '#explorer [data-dd^="folder:"]'); await until(page, () => document.getElementById('ask').open);
    await page.click('#ask-fields [data-ask=again]'); await page.click('#ask-ok'); await until(page, () => M.domains[0].fo);
    assert.strictEqual(await page.evaluate(() => OPTS.cur['dd.drag']), 'n', 'the box sets Options > Data Dictionary > Do not display warning message');
    await page.dragAndDrop('#explorer [data-dd^="domain:"]', '#explorer [data-ddn=domains]'); await until(page, () => !M.domains[0].fo); // the box was ticked: no question
    await page.evaluate(() => optsSet({ 'dd.drag': 'd' })); await page.dragAndDrop('#explorer [data-dd^="domain:"]', '#explorer [data-dd^="folder:"]'); await new Promise(r => setTimeout(r, 300));
    assert.strictEqual(await page.evaluate(() => !!M.domains[0].fo), false, 'Disallow: the drop is ignored'); await page.evaluate(() => optsSet({ 'dd.drag': 'w' }));
    // onto an entity
    const box = await page.evaluate(() => { const r = document.querySelector('#cv [data-e="ec"]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
    await page.dragAndDrop('#explorer [data-dd^="domain:"]', '#cv', { targetPosition: { x: box[0] - (await page.evaluate(() => document.getElementById('cv').getBoundingClientRect().x)), y: box[1] - (await page.evaluate(() => document.getElementById('cv').getBoundingClientRect().y)) } });
    await until(page, () => M.e[0].a.length === 2);
    assert.deepStrictEqual(await page.evaluate(() => { const a = M.e[0].a[1], d = M.domains[0]; return [a.n, a.dom === d.id, !a.pk, validate(M)]; }), ['Cust', true, true, null], 'a non-key attribute named from the domain\'s Attribute Name, bound to it');
    assert.deepStrictEqual(await page.evaluate(() => { const id = DDO.list(M, 'att')[0].id; return [M.e[0].a[1].ab.map(x => x.id === id), M.e[0].a[1].ab !== M.domains[0].ab]; }), [[true], true], 'Migrate (ticked by default): the domain\'s custom property bindings go onto the new attribute (a copy)');
    await close(app);
  });
};
