// Browser tests for relationships: the Relationship Editor, the questions it asks (Duplicate Attribute / Duplicate Relationship / Recursive Relationship),
// Delete Relationship with Make Foreign Keys Native, the four notations and the line options.
const assert = require('assert');
const { launch, stub, tmp, until, cmd, openDrop } = require('../helpers');

// a model of two entities and one relationship, drawn apart on the canvas; the relationship is selected
const MODEL = (rel = {}) => ({ v: 2, target: 'postgres', views: [], e: [{ id: 'p', n: 'P', x: 80, y: 60, a: [{ id: 'p1', n: 'P Id', t: 'CHAR(10)', pk: true }] }, { id: 'c', n: 'C', x: 440, y: 140, a: [{ id: 'c1', n: 'C Id', t: 'CHAR(10)', pk: true }] }], r: [{ id: 'r1', p: 'p', c: 'c', ident: false, card: '1:N', opt: false, ...rel }] });
const setModel = (page, model, select) => page.evaluate(([m, s]) => { load(m, null, true); if (s) { sel = s; panel(); draw(); } }, [model, select || null]);
const lineMid = async page => { const bb = await page.locator('#cv g[data-r] path.rel').first().boundingBox(); return { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 }; };
const openEditor = async page => { const at = await lineMid(page); await page.mouse.dblclick(at.x, at.y); await until(page, () => document.getElementById('re').open); };
const names = (page, id) => page.evaluate(i => M.e.find(e => e.id === i).a.map(a => a.n), id);

module.exports = test => {
  test('rel1: double-clicking a line opens the Relationship Editor: nine tabs, the fields and defaults, OK is one undo step', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setModel(page, MODEL());
    await openEditor(page);
    assert.deepStrictEqual(await page.locator('#re-tabs button').allTextContents(), ['Properties', 'Phrases', 'Name', 'Trigger', 'Definition', 'Note', 'RoleName', 'Compare Options', 'Custom Property Bindings']);
    assert.deepStrictEqual(await page.locator('#re-head .v').allTextContents(), ['P', 'C', 'P Id', 'P Id'], 'Parent Entity, Child Entity, Parent Key(s), Child Key(s)');
    // defaults: non-identifying, mandatory, one to zero or more; the number box waits for "Exactly"
    const checked = async name => page.evaluate(n => document.querySelector(`#re input[name=${n}]:checked`).value, name);
    assert.deepStrictEqual([await checked('type'), await checked('opt'), await checked('cd')], ['nonid', 'false', 'zm']);
    assert.strictEqual(await page.locator('#re input[data-rp=cn]').isDisabled(), true); assert.strictEqual(await page.locator('#re select[data-rp=pkey]').isDisabled(), true, 'only the primary key can be the parent key');
    assert.deepStrictEqual(await page.locator('#re input[name=cd]').evaluateAll(r => r.map(x => x.parentElement.textContent.trim())), ['One to Zero or More', 'One to One or More (P)', 'One to Zero or One (Z)', 'One to Exactly:']);
    await page.check('#re input[name=opt][value=true]');
    assert.strictEqual((await page.locator('#re input[name=cd]').first().evaluate(r => r.parentElement.textContent)).trim(), 'Zero or One to Zero or More', 'the label prefix follows the existence');
    await page.check('#re input[name=type][value=ident]'); assert.strictEqual(await page.locator('#re input[name=opt][value=true]').isDisabled(), true, 'identifying: Optional is greyed'); assert.strictEqual(await checked('opt'), 'false', 'and Mandatory is selected');
    await page.check('#re input[name=type][value=nm]'); assert.strictEqual(await page.locator('#re input[name=cd]').first().isDisabled(), true, 'non-specific: the whole Cardinality group is disabled'); assert.deepStrictEqual(await page.locator('#re input[name=copt]').count(), 2, 'two existence rows P and C');
    assert.strictEqual(await page.locator('#re-head .v').nth(2).textContent(), 'None for Non-Specific Relationships');
    await page.check('#re input[name=type][value=nonid]'); await page.check('#re input[name=opt][value=true]'); await page.check('#re input[name=cd][value=n]'); await page.fill('#re input[data-rp=cn]', '3');
    await page.click('#re [data-rt=phr]'); await page.fill('#re input[data-rp=vp]', 'places'); await page.fill('#re input[data-rp=vc]', 'is placed by');
    await page.click('#re [data-rt=name]'); assert.strictEqual(await page.locator('#re input[data-rp=cname]').inputValue(), '', 'no default constraint name at the logical level'); assert.strictEqual(await page.locator('#re input[data-rp=sn]').isChecked(), false);
    await page.fill('#re input[data-rp=bn]', 'Places'); await page.fill('#re input[data-rp=cname]', 'FK_P_C');
    await page.click('#re [data-rt=trg]'); assert.deepStrictEqual(await page.locator('#re select[data-rp="trg.p.u"] option').allTextContents(), ['None', 'Restrict', 'Cascade', 'Set Null', 'Set Default']); assert.strictEqual(await page.locator('#re select[data-rp="trg.p.i"]').isDisabled(), true, 'parent Insert: None only');
    assert.deepStrictEqual(await page.locator('#re select[data-rp="trg.c.i"] option').allTextContents(), ['None', 'Restrict']); assert.strictEqual(await page.locator('#re select[data-rp="trg.c.d"]').isDisabled(), true, 'child Delete: None only');
    await page.selectOption('#re select[data-rp="trg.p.d"]', 'C'); await page.selectOption('#re select[data-rp="trg.c.u"]', 'R');
    await page.click('#re [data-rt=def]'); await page.locator('#re [data-rich=d]').fill('A place holds many orders.'); await page.click('#re [data-rt=note]'); await page.locator('#re [data-rich=note]').fill('n');
    await page.click('#re [data-rt=role]'); assert.deepStrictEqual(await page.locator('#re table th').allTextContents(), ['Key Name', 'Logical Rolename', 'Default Column Name', 'Default Column Rolename']); assert.deepStrictEqual(await page.locator('#re table td').allTextContents(), ['P Id', '', 'P Id', '']);
    await page.fill('#re input[data-ro]', 'Buyer');
    await page.click('#re [data-rt=cmp]'); await page.check('#re input[data-rp="cx.card"]'); await page.click('#re [data-rt=att]');
    const before = await page.evaluate(() => hi); await page.click('#re-ok'); await until(page, () => !document.getElementById('re').open);
    const r = await page.evaluate(() => M.r[0]);
    assert.deepStrictEqual([r.opt, r.cd, r.cn, r.vp, r.vc, r.bn, r.cname, r.d, r.note, r.cx, r.trg], [true, 'n', 3, 'places', 'is placed by', 'Places', 'FK_P_C', 'A place holds many orders.', 'n', { card: true }, { p: { d: 'C' }, c: { u: 'R' } }]);
    assert.deepStrictEqual(await names(page, 'c'), ['C Id', 'Buyer'], 'a role name replaces the column name entirely');
    assert.strictEqual(await page.evaluate(() => hi), before + 1, 'one undo step'); await cmd(page, 'undo');
    assert.deepStrictEqual(await page.evaluate(() => [M.r[0].cd, M.r[0].bn, M.e[1].a.map(a => a.n)]), [undefined, undefined, ['C Id', 'P Id']], 'undo takes every change back');
    // Cancel changes nothing; a recursive relationship cannot be identifying
    await openEditor(page); await page.check('#re input[name=type][value=ident]'); await page.click('#re-cancel'); assert.strictEqual(await page.evaluate(() => M.r[0].ident), false);
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('rel2: type changes through the editor move the foreign key; non-specific has no key and no resolve button', async () => {
    const { app, page } = await launch(tmp(), { panel: false });
    await setModel(page, MODEL(), 'r1'); await page.evaluate(() => { if (document.getElementById('pn').hidden) document.dispatchEvent(new Event('er-need-panel')); });
    await openEditor(page); await page.check('#re input[name=type][value=ident]'); await page.click('#re-ok'); await until(page, () => !document.getElementById('re').open);
    assert.deepStrictEqual(await page.evaluate(() => M.e[1].a.map(a => [a.n, a.pk])), [['C Id', true], ['P Id', true]], 'identifying: the parent key joins the child key');
    assert.ok(await page.locator('#cv g[data-e=c] .box').getAttribute('rx') === '10', 'the child is drawn as a dependent entity');
    await openEditor(page); await page.check('#re input[name=type][value=nm]'); await page.click('#re-ok'); await until(page, () => !document.getElementById('re').open);
    assert.deepStrictEqual(await names(page, 'c'), ['C Id'], 'non-specific: the child keeps no foreign key');
    assert.strictEqual(await page.locator('[data-act=resolve]').count(), 0, 'no "Resolve to junction table"');
    assert.deepStrictEqual(await page.evaluate(() => { const r = M.r[0]; return [r.card, r.opt, r.copt]; }), ['N:M', true, true]);
    await openEditor(page); await page.check('#re input[name=type][value=nonid]'); await page.click('#re-ok'); await until(page, () => !document.getElementById('re').open);
    assert.deepStrictEqual(await names(page, 'c'), ['C Id', 'P Id'], 'back to non-identifying: the key is propagated again, as a non-key');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('rel3: the Duplicate Attribute dialog has four unselected radios and OK waits; every answer gives its result', async () => {
    const { app, page } = await launch(tmp(), { fkAuto: false });
    const model = () => { const M = MODEL(); M.r = []; M.e[1].a.push({ id: 'nat', n: 'P Id', t: 'CHAR(10)', pk: false }); return M; };
    for (const [value, box, expected] of [['unify', null, ['C Id', 'P Id']], ['replace', null, ['C Id', 'P Id']], ['role', 'Alt Code', ['C Id', 'P Id', 'Alt Code']], ['rename', 'Old Code', ['C Id', 'Old Code', 'P Id']]]) {
      await setModel(page, model()); await page.evaluate(() => { createRel('p', 'c', { card: '1:N' }); });
      await until(page, () => document.getElementById('fkdlg').open);
      assert.strictEqual(await page.locator('#fk-title').textContent(), 'Duplicate Attribute'); assert.ok(/^This relationship adds foreign key attributes to C, which already has an attribute with the same name\. Choose what to do with each clash:$/.test(await page.locator('#fk-intro').textContent()));
      assert.deepStrictEqual(await page.locator('#fkdlg input[type=radio]').evaluateAll(r => r.map(x => [x.value, x.checked])), [['replace', false], ['role', false], ['rename', false], ['unify', false]], 'none selected');
      assert.strictEqual(await page.locator('#fk-ok').isDisabled(), true); assert.strictEqual(await page.locator('#fk-cancel').isHidden(), true, 'no Cancel button');
      assert.deepStrictEqual(await page.locator('#fk-list option').allTextContents(), ['P Id']);
      await page.check(`#fkdlg input[value=${value}]`); if (box) await page.fill(`#fkdlg input[data-n=${value === 'role' ? 'role' : 'rename'}]`, box);
      assert.strictEqual(await page.locator('#fk-ok').isDisabled(), false); await page.click('#fk-ok'); await until(page, () => M.r.length === 1);
      assert.deepStrictEqual(await names(page, 'c'), expected, value);
      // deleting the relationship afterwards (Make Foreign Keys Native unticked): unify and role/rename keep the native attribute, replace removes both
      await page.evaluate(() => { sel = M.r[0].id; panel(); }); await page.click('#pn [data-act=del]'); await until(page, () => document.getElementById('reldel').open); await page.click('#reldel-yes'); await until(page, () => M.r.length === 0);
      assert.deepStrictEqual(await names(page, 'c'), { unify: ['C Id', 'P Id'], replace: ['C Id'], role: ['C Id', 'P Id'], rename: ['C Id', 'Old Code'] }[value], 'after delete: ' + value);
    }
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('rel4b: the second relationship of a pair is unified silently unless the key\'s logical name is its column name, or the key was saved while a duplicate pair existed', async () => {
    const { app, page } = await launch(tmp(), { fkAuto: false });
    const m = MODEL(); m.e[0].a[0].n = 'P Identifier'; m.e[0].a[0].pn = 'p_id'; await setModel(page, m);
    const counts = () => page.evaluate(() => [M.r.length, M.e.reduce((n, e) => n + e.a.length, 0), document.getElementById('fkdlg').open]);
    // edits made while only ONE relationship exists never arm the question: rename, rename back, identical retype
    await page.evaluate(() => { M.e[0].a[0].n = 'P Identifierx'; commit(); M.e[0].a[0].n = 'P Identifier'; commit(); });
    const [r0, a0] = await counts(); await page.evaluate(() => { createRel('p', 'c', { card: '1:N' }); }); await until(page, () => M.r.length === 2);
    assert.deepStrictEqual(await counts(), [r0 + 1, a0, false], 'silent: one relationship more, no attribute, no dialog'); assert.strictEqual(await page.evaluate(() => M.e[1].a.filter(a => a.fk).length), 1, 'one shared column');
    await page.evaluate(() => { createRel('p', 'c', { card: '1:N' }); }); await until(page, () => M.r.length === 3); assert.strictEqual((await counts())[2], false, 'a pair exists but nothing was saved: silent');
    // the key typed into in the Entity Editor and saved (even the same text) while the pair exists: the next one asks
    await page.evaluate(() => { sel = M.e[0].id; openEe(sel, 'attrs'); }); await until(page, () => document.getElementById('ee').open);
    await page.locator('#ee tr.attr').first().locator('[data-k=n]').fill('P Identifier'); await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    await page.evaluate(() => { createRel('p', 'c', { card: '1:N' }); }); await until(page, () => document.getElementById('fkdlg').open);
    assert.strictEqual(await page.locator('#fk-title').textContent(), 'Duplicate Relationship', 'saved with the pair there: the dialog'); await page.click('#fk-cancel'); assert.strictEqual(await page.evaluate(() => M.r.length), 3);
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('rel4e: a Constraint Name typed on a relationship of a duplicate pair makes the next relationship ask; one typed before the pair existed does not', async () => {
    const { app, page } = await launch(tmp(), { fkAuto: false });
    const m = MODEL(); m.e[0].a[0].n = 'P Identifier'; m.e[0].a[0].pn = 'p_id'; await setModel(page, m);
    const name = async (i, text) => { await page.evaluate(i => openRe(M.r[i].id), i); await until(page, () => document.getElementById('re').open); await page.click('#re [data-rt=name]'); await page.fill('#re input[data-rp=cname]', text); await page.click('#re-ok'); await until(page, () => !document.getElementById('re').open); };
    await name(0, 'n1'); await page.evaluate(() => { createRel('p', 'c', { card: '1:N' }); }); await until(page, () => M.r.length === 2); assert.strictEqual(await page.evaluate(() => document.getElementById('fkdlg').open), false, 'typed before the pair existed: silent');
    await page.evaluate(() => { createRel('p', 'c', { card: '1:N' }); }); await until(page, () => M.r.length === 3); assert.strictEqual(await page.evaluate(() => document.getElementById('fkdlg').open), false);
    await name(1, 'n2'); await page.evaluate(() => { createRel('p', 'c', { card: '1:N' }); }); await until(page, () => document.getElementById('fkdlg').open);
    assert.strictEqual(await page.locator('#fk-title').textContent(), 'Duplicate Relationship'); await page.click('#fk-cancel');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('rel4c: a second relationship whose first has a rolename gets a column of its own at once, with no dialog', async () => {
    const { app, page } = await launch(tmp(), { fkAuto: false });
    await setModel(page, MODEL()); // P Id / P Id: the key's name is its column name
    await page.evaluate(() => { const r = M.r[0]; setRole(M, r.id, M.e[0].a[0].id, 'First P'); commit(); });
    const a0 = await page.evaluate(() => M.e[1].a.map(a => a.n)); assert.ok(a0.includes('First P'), a0.join());
    await page.evaluate(() => { createRel('p', 'c', { card: '1:N' }); }); await until(page, () => M.r.length === 2);
    assert.strictEqual(await page.evaluate(() => document.getElementById('fkdlg').open), false, 'no dialog');
    assert.deepStrictEqual(await names(page, 'c'), [...a0, 'P Id'], 'a new column named like the key, at the end');
    await page.evaluate(() => { createRel('p', 'c', { card: '1:N' }); }); await until(page, () => document.getElementById('fkdlg').open);
    assert.strictEqual(await page.locator('#fk-title').textContent(), 'Duplicate Relationship', 'the third one clashes with the second column: it asks'); await page.click('#fk-cancel');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('rel4d: on a silently shared column a column rolename alone splits it with the logical rolename `<key>_1`', async () => {
    const { app, page } = await launch(tmp(), { fkAuto: false });
    const m = MODEL(); m.e[0].a[0].n = 'Modifier ID'; m.e[0].a[0].pn = 'mod_id'; await setModel(page, m);
    await page.evaluate(() => { createRel('p', 'c', { card: '1:N' }); }); await until(page, () => M.r.length === 2);
    assert.deepStrictEqual(await page.evaluate(() => M.e[1].a.map(a => a.n)), ['C Id', 'Modifier ID'], 'one shared column');
    await page.evaluate(() => openRe(M.r[1].id, 'role')); await until(page, () => document.getElementById('re').open); await page.click('#re [data-rt=role]');
    assert.strictEqual(await page.locator('#re input[data-ro]').isDisabled(), false); assert.strictEqual(await page.locator('#re input[data-rc]').isDisabled(), false, 'the column rolename box is enabled for a shared column');
    assert.deepStrictEqual(await page.locator('#re table td').allTextContents().then(t => [t[0], t[2]]), ['Modifier ID', 'mod_id'], 'Default Column Name: the parent column');
    await page.fill('#re input[data-rc]', 'second_col'); await page.click('#re-ok'); await until(page, () => !document.getElementById('re').open);
    assert.deepStrictEqual(await page.evaluate(() => M.e[1].a.map(a => a.n + '/' + cname(a))), ['C Id/C Id', 'Modifier ID/mod_id', 'Modifier ID_1/second_col'], 'attributes +1, the auto logical rolename');
    await page.evaluate(() => openRe(M.r[0].id, 'role')); await until(page, () => document.getElementById('re').open); await page.click('#re [data-rt=role]');
    assert.strictEqual(await page.locator('#re input[data-ro]').inputValue(), 'Modifier ID', 'after the split the first relationship shows the key name as its logical rolename'); assert.strictEqual(await page.locator('#re input[data-rc]').inputValue(), '', 'and no column rolename'); await page.click('#re-cancel');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('undo-numbers: Undo, Delete and Redo never release an entity or relationship number', async () => {
    const { app, page } = await launch(tmp(), { fkAuto: false });
    await setModel(page, { v: 2, target: 'postgres', views: [], r: [], e: [1, 2, 3].map(i => ({ id: 'e' + i, n: 'E' + i, x: 80 * i, y: 60, a: [{ id: 'k' + i, n: 'K' + i, t: 'CHAR(10)', pk: true }] })) });
    const nos = () => page.evaluate(() => [M.e.map(e => e.no), M.r.map(r => r.no)]);
    assert.deepStrictEqual((await nos())[0], [1, 2, 3]);
    await page.evaluate(() => { M.e.push({ id: 'e4', n: 'E4', x: 400, y: 60, a: [{ id: 'k4', n: 'K4', t: 'CHAR(10)', pk: true }] }); commit(); }); assert.deepStrictEqual((await nos())[0], [1, 2, 3, 4]);
    await page.evaluate(() => go(hi - 1)); assert.strictEqual(await page.evaluate(() => M.e.length), 3, 'undone');
    await page.evaluate(() => { M.e.push({ id: 'e5', n: 'E5', x: 400, y: 60, a: [{ id: 'k5', n: 'K5', t: 'CHAR(10)', pk: true }] }); commit(); }); assert.deepStrictEqual((await nos())[0], [1, 2, 3, 5], 'the undone number 4 is not used again');
    await page.evaluate(() => { addRel(M, 'e1', 'e2', {}); commit(); }); await page.evaluate(() => { addRel(M, 'e2', 'e3', {}); commit(); }); assert.deepStrictEqual((await nos())[1], [1, 2]);
    await page.evaluate(() => go(hi - 1)); assert.deepStrictEqual((await nos())[1], [1], 'undone: the second relationship is gone');
    await page.evaluate(() => { addRel(M, 'e3', 'e1', {}); commit(); }); assert.deepStrictEqual((await nos())[1], [1, 3], 'the undone number 2 stays used');
    await page.evaluate(() => go(hi - 1)); await page.evaluate(() => go(hi + 1)); assert.deepStrictEqual((await nos())[1], [1, 3], 'redo restores it');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('rel4: Duplicate Relationship unifies by default; Recursive Relationship waits for a role name and Cancel creates nothing', async () => {
    const { app, page } = await launch(tmp(), { fkAuto: false });
    await setModel(page, MODEL()); await page.evaluate(() => { createRel('p', 'c', { card: '1:N' }); }); await until(page, () => document.getElementById('fkdlg').open);
    assert.strictEqual(await page.locator('#fk-title').textContent(), 'Duplicate Relationship'); assert.ok(/are merged into one unless each gets its own rolename/.test(await page.locator('#fk-intro').textContent()));
    assert.deepStrictEqual(await page.locator('#fkdlg label').allTextContents(), ['Parent Entity:', 'Child Entity:', 'Attribute Name (Read-Only):', 'Logical Rolename:', 'Default Column Name:', 'Default Column Rolename:', ' Synchronize Column Rolename with Logical Rolename']); // a single-key form
    await page.fill('#fkdlg input[data-n=role]', 'Alt'); assert.strictEqual(await page.inputValue('#fk-dcn'), 'Alt', 'the default column name becomes the rolename'); await page.click('#fk-ok'); await until(page, () => M.r.length === 2);
    assert.deepStrictEqual(await names(page, 'c'), ['C Id', 'P Id', 'Alt']);
    // later: a new key reaches both relationships as one unified column, no dialog
    await page.evaluate(() => { M.e[0].a.push({ id: 'k2', n: 'Code2', t: 'CHAR(10)', pk: true }); commit(); }); assert.deepStrictEqual(await names(page, 'c'), ['C Id', 'P Id', 'Alt', 'Code2']);
    assert.strictEqual(await page.locator('#fkdlg').evaluate(d => d.open), false);
    await page.evaluate(() => { M.e[0].a.find(a => a.id === 'k2').pk = false; commit(); }); assert.deepStrictEqual(await names(page, 'c'), ['C Id', 'P Id', 'Alt'], 'unticking the parent key removes the child column');
    // recursive: OK is disabled until a role name is typed; Cancel creates no relationship
    await page.evaluate(() => { createRel('c', 'c', { card: '1:N', opt: true }); }); await until(page, () => document.getElementById('fkdlg').open);
    assert.strictEqual(await page.locator('#fk-title').textContent(), 'Recursive Relationship'); assert.ok(/^This relationship links the entity to itself, so its keys come back into the same entity\./.test(await page.locator('#fk-intro').textContent()));
    assert.strictEqual(await page.locator('#fk-ok').isDisabled(), true); await page.click('#fk-cancel'); assert.strictEqual(await page.evaluate(() => M.r.length), 2, 'nothing created');
    await page.evaluate(() => { createRel('c', 'c', { card: '1:N', opt: true }); }); await until(page, () => document.getElementById('fkdlg').open);
    await page.fill('#fkdlg input[data-n=role]', 'Mgr'); await page.click('#fk-ok'); await until(page, () => M.r.length === 3); assert.deepStrictEqual(await names(page, 'c'), ['C Id', 'Mgr', 'P Id', 'Alt'], 'a recursive key goes right after the key block, ahead of the ordinary foreign keys');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('rel5: Delete Relationship asks (exact text) and Make Foreign Keys Native keeps the columns', async () => {
    const { app, page } = await launch(tmp(), { panel: false });
    await setModel(page, MODEL({ ident: true }), 'r1'); await page.evaluate(() => { document.dispatchEvent(new Event('er-need-panel')); });
    await page.keyboard.press('Delete'); await until(page, () => document.getElementById('reldel').open);
    assert.strictEqual(await page.locator('#reldel-q').evaluate(e => e.textContent), 'Are you sure you want to delete the relationship , \nparent: P -> child: C?'); assert.strictEqual(await page.locator('#reldel-native').isChecked(), false);
    await page.click('#reldel-no'); assert.strictEqual(await page.evaluate(() => M.r.length), 1, 'No keeps it');
    await page.keyboard.press('Delete'); await until(page, () => document.getElementById('reldel').open); await page.check('#reldel-native'); await page.click('#reldel-yes'); await until(page, () => M.r.length === 0);
    assert.deepStrictEqual(await page.evaluate(() => M.e[1].a.map(a => [a.n, a.pk, !!a.fk])), [['C Id', true, false], ['P Id', true, false]], 'identifying: the child keeps "P Id" as a native primary key column');
    assert.strictEqual(await page.locator('#cv g[data-e=c] .box').getAttribute('rx'), '0', 'the child is no longer a dependent entity (square corners)');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('rel6: Model Notation lists the four notations; each draws its symbols', async () => {
    const { app, page } = await launch(tmp(), { panel: false });
    await setModel(page, MODEL({ opt: true, cd: 'om' }));
    const pick = async label => { await openDrop(page, 'notation'); await page.locator('.menu .mi .ml', { hasText: new RegExp(`^${label.replace(/[()]/g, '\\$&')}$`) }).click(); };
    await openDrop(page, 'notation'); assert.deepStrictEqual(await page.evaluate(() => [...document.querySelectorAll('.menu .mi .ml')].map(x => x.textContent)), ['IDEF1X', 'IE (James Martin)', 'Filtered IE (No FKs)', "IE (Crow's Feet)"]); await page.keyboard.press('Escape');
    const rel = () => page.evaluate(() => { const p = document.querySelector('#cv g[data-r] path.rel'); return [p.getAttribute('marker-start'), p.getAttribute('marker-end'), p.hasAttribute('stroke-dasharray'), document.querySelector('#cv g[data-r] text.card').textContent]; });
    assert.deepStrictEqual(await rel(), ['url(#mk-circ)', 'url(#mk-bfoot)', true, 'P'], "IE (Crow's Feet): optional parent circle, one or more = bar + crow's foot + P, dashed");
    await pick('IE (James Martin)'); await until(page, () => M.notation === 'martin'); assert.deepStrictEqual(await rel(), ['url(#mk-circ)', 'url(#mk-bfoot)', false, 'P'], 'James Martin: the same glyphs, solid line');
    await pick('Filtered IE (No FKs)'); await until(page, () => M.notation === 'filtered'); assert.strictEqual(await page.locator('#cv g[data-e=c]').textContent().then(t => /\(FK\)/.test(t)), false, 'no foreign key attributes are drawn');
    await pick('IDEF1X'); await until(page, () => M.notation === 'idef1x'); assert.deepStrictEqual(await rel(), ['url(#mk-dia)', 'url(#mk-dot)', true, 'P'], 'IDEF1X: hollow diamond and a dot');
    await pick("IE (Crow's Feet)"); await until(page, () => M.notation === undefined); assert.ok(await page.locator('#cv path[marker-end="url(#mk-bfoot)"]').count() === 1);
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('rel7: a straight line takes a bend by dragging; Straighten and Remove All Bends remove it; Layout Relationship sets one line', async () => {
    const { app, page } = await launch(tmp(), { panel: false });
    await setModel(page, MODEL(), 'r1'); const at = await lineMid(page);
    await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.move(at.x + 20, at.y + 80, { steps: 5 }); await page.mouse.up();
    await until(page, () => (M.r[0].bd || []).length === 1); assert.ok(await page.locator('#cv g[data-r] circle.bend').count() === 1, 'a handle on the selected line');
    const menu = async label => { const pt = await page.evaluate(() => { const p = document.querySelector('#cv g[data-r] path.rel'), q = p.getPointAtLength(p.getTotalLength() * 0.15), m = p.getScreenCTM(); return { x: q.x * m.a + m.e, y: q.y * m.d + m.f }; }); await page.mouse.click(pt.x, pt.y, { button: 'right' }); await page.locator('.menu .mi .ml', { hasText: new RegExp(`^${label}$`) }).click(); };
    assert.ok(/L/.test(await page.locator('#cv g[data-r] path.rel').first().getAttribute('d')));
    await page.evaluate(() => { sel = M.r[0].id; }); await menu('Straighten Relationship Line'); await until(page, () => !M.r[0].bd); assert.strictEqual(await page.evaluate(() => M.r[0].ls), 'straight');
    await page.evaluate(() => { M.r[0].bd = [{ x: 300, y: 300 }]; commit(); }); await menu('Remove All Bends'); await until(page, () => !M.r[0].bd);
    await page.evaluate(() => { sel = M.r[0].id; }); await menu('Layout Relationship'); await page.locator('.menu .mi .ml', { hasText: /^Elbowed$/ }).click(); await until(page, () => M.r[0].ls === 'elbow');
    assert.ok(/H/.test(await page.locator('#cv g[data-r] path.rel').first().getAttribute('d')), 'a right-angle line');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
