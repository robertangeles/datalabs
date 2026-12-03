// Browser tests for subtype clusters, views and view relationships, inheritance, referential actions and Logical Only / Do Not Generate.
const assert = require('assert');
const { launch, stub, tmp, until, cmd, relTool, placeObject, openDrop } = require('../helpers');

const E = (id, n, x, y, key) => ({ id, n, x, y, a: key === false ? [] : [{ id: id + '_k', n: key || n + ' Id', t: 'CHAR(10)', pk: true }] });
const MODEL = () => ({ v: 2, target: 'postgres', views: [], r: [], e: [E('an', 'Animal', 330, 40), E('dog', 'Dog', 40, 330, false), E('cat', 'Cat', 330, 330, false), E('bird', 'Bird', 620, 330, false), E('fish', 'Fish', 40, 520, 'Fish Id'), E('eel', 'Eel', 330, 520, false)] });
const setModel = (page, model) => page.evaluate(m => { load(m, null, true); const an = M.e.find(e => e.id === 'an'); if (an) an.a.push({ id: 'an_kind', n: 'Kind', t: 'CHAR(10)', pk: false }); commit(); }, model);
const hdr = (page, n) => page.locator('#cv g[data-e]').filter({ has: page.locator('text.t', { hasText: new RegExp(`^${n}$`) }) }).locator('.hd');
const pick = (page, n, mods) => hdr(page, n).click({ position: { x: 6, y: 6 }, ...(mods ? { modifiers: mods } : {}) });
const gesture = async (page, kind, sup, ...subs) => { await relTool(page, kind); await pick(page, sup); for (const s of subs) await pick(page, s); };
const infoText = page => page.evaluate(() => (document.getElementById('info').open ? document.getElementById('info-body').textContent : ''));
const sql = (page, d) => page.evaluate(x => sql(M, x || 'postgres'), d);

module.exports = test => {
  test('sub1: Complete / Incomplete Subtype Group make a cluster at once, Inclusive by default; the editor edits Type, Membership and Discriminator; the symbol draws in every notation', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setModel(page, MODEL());
    await gesture(page, 'sx', 'Animal', 'Dog'); await gesture(page, 'si', 'Animal', 'Cat');
    assert.deepStrictEqual(await page.evaluate(() => M.sc.map(c => [c.type, c.mem])), [['c', 'i'], ['i', 'i']], 'no dialog; Type from the menu item; Inclusive in both cases');
    assert.strictEqual(await page.locator('#cv g[data-sc]').count(), 2, 'two cluster symbols under one supertype');
    assert.deepStrictEqual(await page.evaluate(() => ['dog', 'cat'].map(id => { const a = M.e.find(e => e.id === id).a; return a.map(x => [x.n, x.pk, !!x.fk]); })), [[['Animal Id', true, true]], [['Animal Id', true, true]]], 'each subtype got Animal Id (FK)');
    assert.ok((await page.locator('#cv g[data-e]').filter({ hasText: 'Dog' }).locator('.box').getAttribute('rx')) === '10', 'a subtype is drawn like a dependent entity');
    // the symbol: IE = a dome with a filled arrowhead into the supertype; Complete and Incomplete look the same
    const svg = () => page.locator('#cv').innerHTML(); let s = await svg();
    assert.ok(/marker-end="url\(#mk-arrow\)"/.test(s) && (s.match(/A8 8 0 0 1/g) || []).length === 2 && !/<circle[^>]*r="6"/.test(s), 'IE: dome and arrowhead');
    // double-click the symbol: the Subtype Cluster Editor
    await page.locator('#cv g[data-sc] .hit').first().dblclick(); await until(page, () => document.getElementById('sce').open);
    assert.deepStrictEqual(await page.locator('#sce-tabs button').allTextContents(), ['Subtype', 'Custom Property Bindings']);
    assert.strictEqual(await page.locator('#sce .sce-v').textContent(), 'Animal'); assert.deepStrictEqual(await page.locator('#sce .sce-list li').allTextContents(), ['Dog']);
    const checked = n => page.evaluate(x => document.querySelector(`#sce input[name=${x}]:checked`).value, n);
    assert.deepStrictEqual([await checked('type'), await checked('mem')], ['c', 'i'], 'Complete; Membership Type Inclusive'); assert.strictEqual(await page.locator('#sce select[data-sp=disc]').inputValue(), '', 'the discriminator is empty by default');
    assert.deepStrictEqual(await page.locator('#sce select[data-sp=disc] option').allTextContents(), ['<None>', 'Animal Id', 'Kind'], '<None> and every attribute of the supertype, in order');
    await page.check('#sce input[name=mem][value=x]'); await page.selectOption('#sce select[data-sp=disc]', 'an_kind'); const h0 = await page.evaluate(() => hi); await page.click('#sce-ok'); await until(page, () => !document.getElementById('sce').open);
    assert.strictEqual(await page.evaluate(() => hi), h0 + 1, 'one undo step'); assert.deepStrictEqual(await page.evaluate(() => [M.sc[0].mem, M.sc[0].disc]), ['x', 'an_kind']);
    assert.strictEqual(await page.locator('#cv g[data-sc] text.disc').textContent(), 'Kind'); assert.strictEqual(await page.locator('#cv g[data-sc] text.disc').getAttribute('font-weight'), '700', 'the discriminator is printed in bold');
    s = await svg(); assert.ok(/M[\d.]+ [\d.]+L[\d.]+ [\d.]+M[\d.]+ [\d.]+L/.test(s), 'Exclusive: an X inside the dome');
    // IDEF1X: a circle on bars (two = Complete, one = Incomplete), no arrowhead, membership not drawn
    await page.evaluate(() => { M.notation = 'idef1x'; commit(); }); s = await svg();
    assert.ok(!/url\(#mk-arrow\)/.test(s) && (s.match(/<circle[^>]*r="6"/g) || []).length === 2, 'IDEF1X: circles, no arrowhead');
    assert.ok(/H[\d.]+M[\d.]+ [\d.]+H[\d.]+" fill="none"/.test(s), 'two bars for the Complete cluster'); assert.ok(/<path d="M[\d.]+ [\d.]+H[\d.]+" fill="none"/.test(s), 'one bar for the Incomplete one');
    await page.evaluate(() => { M.notation = 'filtered'; commit(); }); assert.ok(/url\(#mk-arrow\)/.test(await svg()), 'Filtered IE draws the IE symbol');
    // a click on the symbol selects the cluster (panel); the symbol has no cardinality symbols on its lines
    await page.evaluate(() => { M.notation = 'ie'; commit(); }); await page.locator('#cv g[data-sc] .hit').first().click(); assert.ok(/Subtype Group/.test(await page.locator('#pn').textContent()));
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('sub2: refusals (already a member, own key, cycle), Ctrl+click adds subtypes to one cluster, Identifying on the symbol adds one more', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setModel(page, MODEL());
    await gesture(page, 'sx', 'Animal', 'Cat'); await gesture(page, 'sx', 'Cat', 'Eel'); assert.strictEqual(await page.evaluate(() => M.sc.length), 2, 'a chain is allowed');
    assert.ok(await page.evaluate(() => M.e.find(e => e.id === 'eel').a.some(a => a.n === 'Animal Id' && a.pk)), 'the root key propagates through the chain under the same name');
    await gesture(page, 'sx', 'Bird', 'Eel'); await until(page, () => document.getElementById('info').open);
    assert.strictEqual(await infoText(page), 'This entity is already a member of another subtype group.'); await page.click('#info-ok');
    await gesture(page, 'sx', 'Animal', 'Fish'); await until(page, () => document.getElementById('info').open);
    assert.ok(/^Only an entity without primary keys can be a subtype\./.test(await infoText(page))); await page.click('#info-ok');
    await gesture(page, 'sx', 'Eel', 'Animal'); assert.strictEqual(await infoText(page), '', 'a cycle gets no message'); assert.strictEqual(await page.evaluate(() => M.sc.length), 2, 'and nothing is created');
    assert.strictEqual(await page.evaluate(() => mode), 'rel', 'the tool stays armed'); await cmd(page, 'selectTool');
    // Ctrl+click: several subtypes in ONE cluster
    await page.evaluate(() => { M.e.push({ id: 'ant', n: 'Ant', x: 620, y: 520, a: [] }, { id: 'owl', n: 'Owl', x: 40, y: 700, a: [] }); commit(); fit(); });
    await relTool(page, 'sx'); await pick(page, 'Bird'); await pick(page, 'Dog', ['Control']); await pick(page, 'Ant', ['Control']);
    assert.strictEqual(await page.evaluate(() => M.sc.length), 3, 'one new cluster'); assert.deepStrictEqual(await page.evaluate(() => M.r.filter(r => r.sc === M.sc[2].id).map(r => r.c).sort()), ['ant', 'dog']);
    await cmd(page, 'selectTool');
    // the Identifying tool: the cluster symbol, then the entity to add
    const sym = page.locator(`#cv g[data-sc="${await page.evaluate(() => M.sc[2].id)}"] .hit`); await relTool(page, 'ident'); await sym.click(); await pick(page, 'Owl');
    assert.deepStrictEqual(await page.evaluate(() => M.r.filter(r => r.sc === M.sc[2].id).map(r => r.c).sort()), ['ant', 'dog', 'owl']); assert.strictEqual(await page.evaluate(() => mode), null, 'the Identifying tool is disarmed after one use');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('sub3: a subtype given a key of its own: the warning, OK dissolves the cluster into an identifying relationship with a composite key; Cancel keeps it', async () => {
    const { app, page } = await launch(tmp(), { msgbox: [1] }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setModel(page, MODEL()); await page.evaluate(() => { addSubtypes(M, 'an', ['dog', 'cat']); commit(); sel = 'dog'; panel(); draw(); });
    const own = async () => { await page.click('#pn #ee-open'); await until(page, () => document.getElementById('ee').open); await page.click('#ee [data-et=attrs]'); await page.click('#ee [data-nattr]'); const row = page.locator('#ee tr.attr.sel'); await row.locator('[data-k=n]').fill('Dog Code'); await row.locator('[data-k=pk]').click(); };
    await own(); await until(page, () => !document.getElementById('ee').open || true); await new Promise(r => setTimeout(r, 300));
    assert.strictEqual(await page.locator('#ee tr.attr.sel').locator('[data-k=pk]').isChecked(), false, 'Cancel: the box is not ticked'); await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.ok(await page.evaluate(() => M.r.find(r => r.c === 'dog').sc), 'the cluster is untouched');
    await app.close();
    const b = await launch(tmp(), { msgbox: [0] }); const page2 = b.page;
    await setModel(page2, MODEL()); await page2.evaluate(() => { addSubtypes(M, 'an', ['dog', 'cat']); commit(); sel = 'dog'; panel(); draw(); });
    await page2.click('#pn #ee-open'); await until(page2, () => document.getElementById('ee').open); await page2.click('#ee [data-et=attrs]'); await page2.click('#ee [data-nattr]');
    const row = page2.locator('#ee tr.attr.sel'); await row.locator('[data-k=n]').fill('Dog Code'); await row.locator('[data-k=pk]').click(); await new Promise(r => setTimeout(r, 300));
    assert.strictEqual(await page2.locator('#ee tr.attr.sel').locator('[data-k=pk]').isChecked(), true, 'OK: ticked'); await page2.click('#ee-ok'); await until(page2, () => !document.getElementById('ee').open);
    assert.deepStrictEqual(await page2.evaluate(() => { const r = M.r.find(x => x.c === 'dog'), d = M.e.find(e => e.id === 'dog'); return [r.sc, r.ident, r.card, d.a.filter(a => a.pk).map(a => a.n), M.sc.length, M.r.find(x => x.c === 'cat').sc === M.sc[0].id]; }), [undefined, true, '1:N', ['Animal Id', 'Dog Code'], 1, true]);
    assert.strictEqual(await page2.locator('#cv g[data-sc]').count(), 1, 'the symbol of the other cluster stays');
    await stub(b.app, 'showMessageBox', { response: 1 }); await b.app.close();
  });

  test('sub4: Delete Subtype Group asks, takes the children\'s inherited key with it; deleting a subtype link asks about Make Foreign Keys Native', async () => {
    const { app, page } = await launch(tmp(), { msgbox: [0] }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setModel(page, MODEL()); await page.evaluate(() => { addSubtypes(M, 'an', ['dog', 'cat']); addSubtypes(M, 'cat', ['eel']); addSubtypes(M, 'an', ['bird']); commit(); });
    await page.locator('#cv g[data-sc] .hit').first().click({ button: 'right' }); assert.deepStrictEqual(await page.locator('.menu .mi .ml').allTextContents(), ['Edit Subtype Group…', 'Delete Subtype Group', 'Comments…', 'Subtype Group Color…', 'Compare and Merge Utility…', 'Submodel Synch Utility…', 'Build Database Script…', 'Generate Reports…'], 'the cluster menu (Compare and Merge and Submodel Synch are there; Comments…)'); await page.keyboard.press('Escape');
    await page.locator('#cv g[data-sc] .hit').first().click(); await page.click('#pn [data-act=del]'); await until(page, () => M.sc.length === 2);
    assert.deepStrictEqual(await page.evaluate(() => ['dog', 'cat', 'eel', 'bird'].map(id => M.e.find(e => e.id === id).a.length)), [0, 0, 0, 1], 'children lose the key, and what depended on it; the other clusters stay');
    await cmd(page, 'undo'); assert.strictEqual(await page.evaluate(() => M.sc.length), 3, 'undoable');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('sub5: the physical model draws subtype links as identifying relationships with cardinality Z and writes INHERITS when asked; Inherits and Do Not Generate in the Relationship Editor', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setModel(page, MODEL()); await page.evaluate(() => { addSubtypes(M, 'an', ['dog', 'cat']); addRel(M, 'an', 'fish', { ident: true }); commit(); });
    await page.selectOption('#viewmode', 'physical');
    assert.strictEqual(await page.locator('#cv g[data-sc]').count(), 0, 'no cluster symbol in the physical model'); assert.ok((await page.locator('#cv text.card').allTextContents()).includes('Z'), 'cardinality Z on the subtype links');
    let out = await sql(page); assert.ok(/CONSTRAINT "RefAnimal\d+" \n    FOREIGN KEY \("Animal Id"\)/.test(out) && !out.includes('INHERITS'));
    await page.evaluate(() => { addPhysical(M, 'PG2'); commit(); openPm(); }); await until(page, () => document.getElementById('pm').open); await page.selectOption('#pm-si', 'inh'); await page.evaluate(() => document.getElementById('pm').close());
    assert.strictEqual(await page.evaluate(() => M.subinh), true); out = await sql(page); assert.ok(/CREATE TABLE "Cat"\(\n\s+CONSTRAINT "PK\d+" PRIMARY KEY \("Animal Id"\)\n\) INHERITS \("Animal"\) \n;/.test(out), out); // (the script ends the list with a space)
    assert.ok(/marker-start="url\(#mk-triS\)"/.test(await page.locator('#cv').innerHTML()), 'a hollow triangle at the parent end');
    // the Inherits box of an identifying relationship (own key): Existence and Cardinality grey out, the type radios do not
    await page.evaluate(() => { M.subinh = false; commit(); const r = M.r.find(x => x.c === 'fish'); sel = r.id; openRe(r.id); }); await until(page, () => document.getElementById('re').open);
    assert.strictEqual(await page.locator('#re input[data-rp=inh]').count(), 1, 'Inherits is offered (PostgreSQL, physical, identifying)'); assert.strictEqual(await page.locator('#re-dng').isVisible(), true, 'Do Not Generate is a physical editor box');
    await page.check('#re input[data-rp=inh]');
    assert.strictEqual(await page.locator('#re input[name=opt]').first().isDisabled(), true); assert.strictEqual(await page.locator('#re input[name=cd]').first().isDisabled(), true); assert.strictEqual(await page.locator('#re input[name=type]').first().isDisabled(), false, 'the Type radios stay enabled');
    await page.click('#re-ok'); await until(page, () => !document.getElementById('re').open); assert.strictEqual(await page.evaluate(() => M.r.find(x => x.c === 'fish').inh), true);
    out = await sql(page); assert.ok(/CREATE TABLE "Fish"\([^;]*\) INHERITS \("Animal"\)/.test(out) && !/"Animal Id"[^\n]*NOT NULL/.test(out.split('CREATE TABLE "Fish"')[1].split(';')[0]), 'only its own key is declared');
    await page.selectOption('#viewmode', 'logical'); await page.evaluate(() => { openRe(M.r.find(x => x.c === 'fish').id); }); await until(page, () => document.getElementById('re').open);
    assert.strictEqual(await page.locator('#re-dng').isVisible(), false, 'not in the logical editor'); assert.strictEqual(await page.locator('#re input[data-rp=inh]').count(), 0); await page.click('#re-cancel');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('sub6: the Trigger tab\'s Parent Update / Parent Delete become ON DELETE / ON UPDATE (PostgreSQL and SQL Server orders); Logical Only and Do Not Generate', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const M0 = () => ({ v: 2, target: 'postgres', views: [], r: [], e: [E('c', 'Cust', 60, 60), E('o', 'Ord', 420, 60)] });
    await setModel(page, M0()); await page.evaluate(() => { M.e.find(e => e.id === 'an') || 0; const r = addRel(M, 'c', 'o'); commit(); sel = r.id; openRe(r.id); }); await until(page, () => document.getElementById('re').open);
    await page.click('#re [data-rt=trg]'); await page.selectOption('#re select[data-rp="trg.p.d"]', 'C'); await page.selectOption('#re select[data-rp="trg.p.u"]', 'R'); await page.click('#re-ok'); await until(page, () => !document.getElementById('re').open);
    let pg = await sql(page); assert.ok(/REFERENCES "Cust"\("Cust Id"\) ON DELETE CASCADE ON UPDATE RESTRICT/.test(pg), pg); assert.ok(!/TRIGGER/i.test(pg), 'no triggers are generated');
    const ms = await sql(page, 'sqlserver'); assert.ok(/REFERENCES Cust\(\[Cust Id\]\) ON DELETE CASCADE\n/.test(ms) && !/ON UPDATE RESTRICT/.test(ms), ms);
    // Logical Only on the relationship (the logical editor's box): neither the constraint nor the column in the physical model, and the logical model keeps both
    await page.evaluate(() => { const r = M.r[0]; sel = r.id; openRe(r.id); }); await until(page, () => document.getElementById('re').open); await page.check('#re-lo input'); await page.click('#re-ok'); await until(page, () => !document.getElementById('re').open);
    pg = await sql(page); assert.ok(!pg.includes('FOREIGN KEY') && !/CREATE TABLE "Ord"\([^;]*Cust Id/.test(pg), pg); assert.ok(await page.evaluate(() => M.e.find(e => e.id === 'o').a.some(a => a.n === 'Cust Id')), 'the logical model keeps the column');
    // Do Not Generate on the relationship (physical editor): only the constraint is left out
    await page.evaluate(() => { delete M.r[0].lo; commit(); }); await page.selectOption('#viewmode', 'physical'); await page.evaluate(() => { openRe(M.r[0].id); }); await until(page, () => document.getElementById('re').open); await page.check('#re-dng input'); await page.click('#re-ok'); await until(page, () => !document.getElementById('re').open);
    pg = await sql(page); assert.ok(!pg.includes('FOREIGN KEY') && /CREATE TABLE "Ord"\([^;]*"Cust Id"/.test(pg), 'the column stays, the constraint goes');
    // Do Not Generate on a table (the physical table editor's box)
    await page.evaluate(() => { delete M.r[0].dng; commit(); sel = 'c'; panel(); }); await page.click('#pn #ee-open'); await until(page, () => document.getElementById('ee').open); await page.check('#ee [data-p=dng]'); await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    pg = await sql(page); assert.ok(!pg.includes('CREATE TABLE "Cust"') && !pg.includes('FOREIGN KEY') && /CREATE TABLE "Ord"\([^;]*"Cust Id"/.test(pg), 'no CREATE TABLE, no foreign key to it, the child column stays');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('view1: Design > View on selected tables reads them (a view relationship from each); with nothing selected it is empty; the View Relationship item waits for a view; the View Editor and its DDL', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const M0 = () => ({ v: 2, target: 'postgres', views: [], r: [], e: [E('c', 'Cust', 60, 60), { ...E('o', 'Ord1', 420, 60, 'Ord1 Id'), a: [{ id: 'o_k', n: 'Ord1 Id', t: 'CHAR(10)', pk: true }, { id: 'o_c', n: 'Cust Id', t: 'CHAR(10)', pk: false }] }] });
    await setModel(page, M0()); await page.evaluate(() => { M.e.find(e => e.id === 'an'); }).catch(() => {});
    await openDrop(page, 'rel'); assert.strictEqual(await page.locator('.menu .mi', { hasText: 'View Relationship' }).first().evaluate(el => el.classList.contains('off')), true, 'View Relationship is disabled until a view exists'); await page.keyboard.press('Escape');
    // two tables selected (click, Ctrl+click), the View tool, a click on the canvas
    await pick(page, 'Cust'); await pick(page, 'Ord1', ['Control']); await placeObject(page, 'addV');
    assert.deepStrictEqual(await page.evaluate(() => M.views[0].tb.map(t => [t.e, t.al])), [['c', 'Cu'], ['o', 'Ord']], 'a view of the two tables, aliases from their names'); assert.strictEqual(await page.locator('#cv g[data-vw]').count(), 2, 'a dotted relationship from each table');
    assert.strictEqual(await page.evaluate(() => M.views[0].n), 'View1');
    await placeObject(page, 'addV');
    assert.deepStrictEqual(await page.evaluate(() => [M.views[1].n, M.views[1].tb.length, M.vr.length]), ['View2', 0, 2], 'an empty view, no relationship');
    // the editor: tabs in order; columns are not selected automatically
    await page.evaluate(() => { sel = M.views[0].id; panel(); }); await page.click('#pn [data-act=vedit]'); await until(page, () => document.getElementById('vwe').open);
    assert.deepStrictEqual(await page.locator('#vwe-tabs button').allTextContents(), ['Entity', 'Attribute', 'Where', 'Group By', 'Having', 'DDL', 'Options', 'Definition', 'Notes', 'Find Usages', 'Permissions', 'Security Information', 'Custom Property Bindings']);
    assert.strictEqual(await page.locator('#vwe-body tr [data-va]').count(), 2); await page.click('#vwe [data-vt=col]'); assert.strictEqual(await page.locator('#vwe-body [data-vc]').count(), 0, 'no columns at the start');
    await page.click('#vwe [data-vb=caddall]'); await until(page, () => document.getElementById('info').open); assert.ok(/duplicate column names/.test(await infoText(page)), 'two Cust Id columns: the duplicate-name notice'); await page.click('#info-ok');
    await page.locator('#vwe-body input[data-vcf=al]').nth(0).fill('CustKey');
    await page.click('#vwe [data-vt=ddl]'); const ddl = await page.locator('#vwe-body textarea').inputValue(); assert.ok(/^CREATE VIEW "View1" AS\nSELECT /.test(ddl) && /FROM "Cust" Cu, "Ord1" Ord$/.test(ddl), ddl);
    await page.fill('#vwe-head input[data-vp=n]', 'VCustOrd'); await page.click('#vwe-ok'); await until(page, () => !document.getElementById('vwe').open);
    assert.ok((await page.locator('#cv g[data-v] text').allTextContents()).some(t => t === 'CustKey' || t === 'Cust Id'), 'the box lists the view columns'); assert.ok((await sql(page)).includes('CREATE VIEW "VCustOrd"   AS\nSELECT '));
    // deleting the view relationship takes the table (and its columns) out of the view
    await page.locator('#cv g[data-vw] .hit').first().click({ force: true }); await stub(app, 'showMessageBox', { response: 0 }); await page.click('#pn [data-act=del]'); await until(page, () => M.views[0].tb.length === 1);
    assert.strictEqual(await page.evaluate(() => M.vr.filter(r => r.c === M.views[0].id).length), 1);
    // the View Relationship tool: the table, then the view (adds the table with an alias, no columns)
    await relTool(page, 'vr'); await pick(page, 'Cust'); await page.locator('#cv g[data-v]').first().locator('.hd').click({ position: { x: 6, y: 6 } });
    assert.deepStrictEqual(await page.evaluate(() => M.views[0].tb.length), 2);
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
