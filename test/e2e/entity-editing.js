// Entity and attribute editing.
const assert = require('assert');
const { launch, stub, tmp, until, cmd, addEmpty, nameEntity, addAttribute, addKey, openDrop } = require('../helpers');

module.exports = test => {
  const close = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
  const rightClick = async (page, id) => { const b = await page.locator(`g[data-e="${id}"]`).boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height - 4, { button: 'right' }); };

  test('entity editing: Design > Attribute and the context menu Add Attribute give the selected entity an attribute', async () => {
    const { app, page } = await launch(tmp());
    await addEmpty(page); await nameEntity(page, 'Customer');
    await cmd(page, 'addAttr'); await until(page, () => document.getElementById('ee').open);
    assert.strictEqual(await page.evaluate(() => document.querySelector('#ee [data-et=attrs]').classList.contains('on')), true, 'the Attributes tab');
    await page.keyboard.type('Email'); await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.deepStrictEqual(await page.evaluate(() => M.e[0].a.map(a => a.n)), ['Email']);
    const id = await page.evaluate(() => M.e[0].id);
    await rightClick(page, id); await page.locator('.menu .mi:has-text("Add Attribute")').click(); await until(page, () => document.getElementById('ee').open);
    await page.keyboard.type('Phone'); await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.deepStrictEqual(await page.evaluate(() => M.e[0].a.map(a => a.n)), ['Email', 'Phone']);
    await page.evaluate(() => { sel = null; panel(); draw(); }); 
    assert.strictEqual(await page.locator('#bar [data-cmd=addAttr]').isDisabled(), true, 'with no entity selected the button is off');
    await close(app);
  });

  test('entity editing: Cancel in the Entity Editor always asks to discard', async () => {
    const { app, page } = await launch(tmp());
    await addEmpty(page); await nameEntity(page, 'Customer');
    await page.click('#pn #ee-open'); await until(page, () => document.getElementById('ee').open);
    await page.click('#ee-cancel'); await until(page, () => document.getElementById('reldel').open); assert.strictEqual(await page.locator('#reldel-q').textContent(), 'Discard all the changes?', 'asked even untouched'); await page.click('#reldel-yes'); await until(page, () => !document.getElementById('ee').open);
    await page.click('#pn #ee-open'); await until(page, () => document.getElementById('ee').open);
    await page.fill('#ee [data-p=n]', 'Changed'); await page.click('#ee-cancel');
    assert.strictEqual(await page.locator('#reldel-q').textContent(), 'Discard all the changes?');
    await page.click('#reldel-no'); assert.strictEqual(await page.evaluate(() => document.getElementById('ee').open), true, 'No keeps the editor');
    assert.strictEqual(await page.inputValue('#ee [data-p=n]'), 'Changed');
    await page.keyboard.press('Escape'); await until(page, () => document.getElementById('reldel').open); await page.click('#reldel-yes');
    await until(page, () => !document.getElementById('ee').open); assert.strictEqual(await page.evaluate(() => M.e[0].n), 'Customer', 'Yes discards');
    await close(app);
  });

  const drop = async (page, dx = 40) => { // (the tool stays armed after the first: a second drop only clicks)
    if (!(await page.evaluate(() => mode === 'ent'))) await cmd(page, 'addE'); // Design > Entity, click the canvas, Enter on the default name (the inline attribute box opens)
    const r = await page.locator('#cv').boundingBox(); await page.mouse.click(r.x + dx, r.y + 40); await until(page, () => !!document.getElementById('inl')); await page.keyboard.press('Enter');
  };

  test('entity editing: Enter after a new entity name asks for its key attributes inline, with a Datatype box', async () => {
    const { app, page } = await launch(tmp());
    await drop(page); await until(page, () => !!document.getElementById('inla-n'));
    await page.keyboard.type('Customer Id'); await page.keyboard.press('Enter');
    assert.strictEqual(await page.locator('#inla-t').isVisible(), true); assert.strictEqual(await page.inputValue('#inla-d'), 'CHAR(10)', 'the default datatype');
    assert.strictEqual(await page.locator('#inla-t label').textContent(), 'Datatype');
    await page.keyboard.press('Enter'); await until(page, () => M.e[0].a.length === 1 && !document.getElementById('inla-t') ? false : true); await until(page, () => !!document.getElementById('inla-n') && document.getElementById('inla-t').hidden);
    await page.keyboard.type('customer id'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); // the same name again: refused
    assert.strictEqual(await toastText(page), 'Duplicate Primary Key.'); assert.strictEqual(await page.evaluate(() => M.e[0].a.length), 1);
    await page.fill('#inla-n', 'Email'); await page.keyboard.press('Enter'); await page.fill('#inla-d', 'VARCHAR(80)'); await page.click('#inla-ok');
    await until(page, () => M.e[0].a.length === 2 && !!document.getElementById('inla-n'));
    await page.keyboard.press('Escape'); await until(page, () => !document.getElementById('inla'));
    assert.deepStrictEqual(await page.evaluate(() => M.e[0].a.map(a => [a.n, a.t, a.pk])), [['Customer Id', 'CHAR(10)', true], ['Email', 'VARCHAR(80)', true]], 'every row added this way is a primary key attribute');
    await drop(page, 400); await until(page, () => !!document.getElementById('inla-n')); await page.keyboard.press('Escape'); await until(page, () => !document.getElementById('inla'));
    assert.strictEqual(await page.evaluate(() => M.e[1].a.length), 0, 'Esc at once leaves the entity empty');
    await close(app);
  });
  const toastText = page => page.evaluate(() => document.getElementById('toast').textContent);

  test('entity editing: the Resize handles and Ctrl+R', async () => {
    const { app, page } = await launch(tmp());
    await addEmpty(page); await nameEntity(page, 'Customer'); await page.evaluate(() => { const e = M.e[0]; e.a.push({ id: uid(), n: 'Name', t: 'CHAR(10)', pk: true }); commit(); sel = e.id; panel(); draw(); });
    assert.strictEqual(await page.locator('g[data-e] .rh').count(), 8, 'eight handles on a selected entity');
    const [w0, h0] = await page.evaluate(() => [DG.wOf(ctx(), M.e[0]), DG.H(M.e[0], ctx())]);
    const b = await page.locator('g[data-e] .rh[data-rh=se]').boundingBox(), cx = b.x + b.width / 2, cy = b.y + b.height / 2;
    await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx + 60, cy + 40, { steps: 5 }); await page.mouse.up();
    const z = await page.evaluate(() => M.e[0].sz); assert.ok(z && z.w > w0 + 30 && z.h > h0 + 20, JSON.stringify([z, w0, h0]));
    const nb = await page.locator('g[data-e] .rh[data-rh=nw]').boundingBox(); await page.mouse.move(nb.x + 3, nb.y + 3); await page.mouse.down(); await page.mouse.move(nb.x + 123, nb.y + 3, { steps: 5 }); await page.mouse.up();
    assert.ok((await page.evaluate(() => M.e[0].sz.w)) < z.w - 50, 'dragging a west handle narrows it (the text is clipped)'); assert.strictEqual(await page.locator('g[data-e] [clip-path]').count(), 1);
    await page.keyboard.press('Control+r'); await until(page, () => !M.e[0].sz);
    assert.deepStrictEqual(await page.evaluate(() => [DG.wOf(ctx(), M.e[0]), DG.H(M.e[0], ctx())]), [w0, h0], 'Resize fits the entity to its text again');
    await page.keyboard.press('Control+z'); await until(page, () => !!M.e[0].sz);
    await close(app);
  });

  test('entity editing: Comments dialog (list with Add, Delete, Delete All) and Alt+C', async () => {
    const { app, page } = await launch(tmp());
    await addEmpty(page); await nameEntity(page, 'Customer');
    await page.keyboard.press('Alt+c'); await until(page, () => document.getElementById('cm').open);
    assert.strictEqual(await page.locator('#cm-add').isDisabled(), true, 'Add waits for text'); assert.strictEqual(await page.locator('#cm-del').isDisabled(), true); assert.strictEqual(await page.locator('#cm-all').isDisabled(), false, 'Delete All is enabled on an empty list'); assert.strictEqual(await page.textContent('#cm-t'), 'Comments - Customer');
    await page.fill('#cm-text', '<img src=x onerror="window.pwned=1">first'); await page.click('#cm-add'); await page.fill('#cm-text', 'second'); await page.click('#cm-add');
    assert.deepStrictEqual(await page.locator('#cm-list .cm-t').allTextContents(), ['second', '<img src=x onerror="window.pwned=1">first'], 'shown as text, newest on top');
    assert.ok(/\d/.test(await page.locator('#cm-list .cm-h').first().textContent()), 'every comment shows its time (and author)'); assert.deepStrictEqual(await page.evaluate(() => M.e[0].cmt === undefined), true, 'nothing is saved before OK');
    assert.strictEqual(await page.evaluate(() => !!window.pwned || !!document.querySelector('#cm img')), false);
    await page.locator('#cm-list .cm-item').first().locator('.cm-t').click(); await page.click('#cm-del'); await page.fill('#cm-text', 'third'); await page.click('#cm-add'); await page.click('#cm-ok'); await until(page, () => !document.getElementById('cm').open);
    assert.deepStrictEqual(await page.evaluate(() => M.e[0].cmt.map(c => c.t)), ['<img src=x onerror="window.pwned=1">first', 'third']); assert.ok(await page.evaluate(() => M.e[0].cmt.every(c => !isNaN(Date.parse(c.d)) && typeof c.u === 'string')), 'each comment keeps who and when'); assert.strictEqual(await page.evaluate(() => validate(M)), null);
    await rightClick(page, await page.evaluate(() => M.e[0].id)); await page.locator('.menu .mi:has-text("Comments")').click(); await until(page, () => document.getElementById('cm').open);
    assert.strictEqual(await page.locator('#cm-list .cm-item').count(), 2, 'the right-click menu opens the same dialog'); assert.ok(await page.locator('#cm-help').isVisible(), 'Help button');
    await page.locator('#cm-list .cm-item').first().locator('.cm-x').click(); assert.strictEqual(await page.locator('#cm-list .cm-item').count(), 1, 'the red X deletes one comment');
    await page.click('#cm-all'); await stub(app, 'showMessageBox', { response: 1 }); await page.click('#cm-cancel'); await page.waitForTimeout(300); assert.ok(await page.evaluate(() => document.getElementById('cm').open), 'Cancel after a change asks "Discard all the changes?"; No keeps the dialog');
    await stub(app, 'showMessageBox', { response: 0 }); await page.click('#cm-cancel'); await until(page, () => !document.getElementById('cm').open); assert.strictEqual(await page.evaluate(() => M.e[0].cmt.length), 2, 'Cancel keeps them');
    // Design > Comments (grey until an object is selected) opens the same dialog; a comment saved before the stamp (a bare string) still opens and validates
    await page.evaluate(() => { sel = null; panel(); draw(); }); await page.click('#rtabs [data-tab=design]'); assert.strictEqual(await page.locator('#bar .rp.on [data-cmd=comments]').isDisabled(), true, 'grey with nothing selected');
    await page.evaluate(() => { M.e[0].cmt.push('old text'); sel = M.e[0].id; panel(); draw(); SH.exRender(); }); assert.strictEqual(await page.evaluate(() => validate(M)), null, 'a bare string is still a comment');
    await page.click('#bar .rp.on [data-cmd=comments]'); await until(page, () => document.getElementById('cm').open); assert.strictEqual(await page.locator('#cm-list .cm-item').count(), 3); assert.strictEqual(await page.locator('#cm-list .cm-t').first().textContent(), 'old text'); await page.click('#cm-cancel');
    await page.keyboard.press('Alt+c'); await until(page, () => document.getElementById('cm').open); await page.click('#cm-all'); await page.click('#cm-ok'); await until(page, () => !document.getElementById('cm').open);
    assert.strictEqual(await page.evaluate(() => M.e[0].cmt), undefined, 'Delete All leaves no trace');
    await close(app);
  });

  const setColor = (page, sel, v) => page.locator(sel).evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);
  test('entity editing: Entity/Attributes Colors and Fonts and Selection Style', async () => {
    const { app, page } = await launch(tmp());
    await addEmpty(page); await nameEntity(page, 'Customer'); await page.evaluate(() => { const e = M.e[0]; e.a.push({ id: uid(), n: 'Name', t: 'CHAR(10)', pk: true }); commit(); sel = e.id; panel(); draw(); });
    const id = await page.evaluate(() => M.e[0].id);
    await rightClick(page, id); await page.locator('.menu .mi:has-text("Entity Color and Font Settings")').click(); await page.locator('.menu .mi:has-text("Entity/Attributes Colors and Fonts")').click(); await until(page, () => document.getElementById('es').open);
    assert.deepStrictEqual(await page.locator('#es [data-es=cat] option').allTextContents(), ['Non-Inherited Primary Keys', 'Inherited Primary Keys', 'Non-Inherited Non-Keys', 'Inherited Non-Keys', 'Primary Key Index', 'Unique Indexes', 'Non-Unique Indexes', 'Custom Properties', 'Triggers', 'Security Classification', 'Entity Name']);
    await setColor(page, '#es [data-es=bg]', '#ffeecc'); await setColor(page, '#es [data-es=ol]', '#112233'); await page.selectOption('#es [data-es=cat]', 'en'); await setColor(page, '#es [data-es=fc]', '#ff0000');
    assert.ok((await page.locator('#es-prev').innerHTML()).includes('fill:#ff0000'), 'the preview follows live');
    assert.strictEqual(await page.evaluate(() => M.e[0].bg), undefined, 'nothing changes before OK');
    await page.fill('#es [data-esf=f]', 'x";}body{x:y'); await page.click('#es-ok'); assert.ok(/letters, digits/.test(await page.textContent('#es-err')), 'a hostile font name is refused'); await page.fill('#es [data-esf=f]', 'Courier New');
    await page.selectOption('#es [data-esf=st]', 'Bold'); await page.click('#es-ok'); await until(page, () => !document.getElementById('es').open);
    assert.deepStrictEqual(await page.evaluate(() => { const e = M.e[0]; return [e.bg, e.ol, e.fc, e.ff]; }), ['#ffeecc', '#112233', { en: '#ff0000' }, { en: { f: 'Courier New', b: true } }]);
    const css = await page.evaluate(() => { const g = document.querySelector('g[data-e]'); return [g.querySelector('rect.box').getAttribute('style'), g.querySelector('text.f-en').getAttribute('style')]; });
    assert.ok(css[0].includes('fill:#ffeecc') && css[1].includes('fill:#ff0000') && css[1].includes('Courier New'), css.join(' | '));
    await page.keyboard.press('Control+z'); await until(page, () => M.e[0].bg === undefined); await page.keyboard.press('Control+y'); await until(page, () => M.e[0].bg === '#ffeecc');
    // Selection Style (Diagram ribbon)
    await page.evaluate(() => { sel = M.e[0].id; panel(); draw(); }); await openDrop(page, 'objStyle');
    assert.deepStrictEqual(await page.locator('.menu .mi .ml').allTextContents(), ['Object Colors and Fonts…', 'Set Object Back to Submodel Defaults', 'Background Color', 'Outline Color', 'Text Color']);
    await page.locator('.menu .mi:has-text("Background Color")').dispatchEvent('click'); assert.strictEqual(await page.locator('.menu[data-level="1"] .mcell').count(), 20, 'the gallery: 20 swatches'); assert.deepStrictEqual(await page.locator('.menu[data-level="1"] .mgrid').evaluateAll(g => g.map(x => x.children.length)), [20]); assert.deepStrictEqual(await page.locator('.menu[data-level="1"] .mi .ml').allTextContents(), ['Automatic', 'More Colors…']); await page.locator('.menu[data-level="1"] .mi[title="Red"]').click();
    await until(page, () => M.e[0].bg === '#ff0000'); await page.click('#bar .rp.on [data-drop=objStyle]'); await page.locator('.menu .mi:has-text("Text Color")').dispatchEvent('click'); await page.locator('.menu[data-level="1"] .mi[title="Blue"]').click();
    await until(page, () => M.e[0].fc && M.e[0].fc.pk === '#0000ff' && M.e[0].fc.en === '#0000ff');
    await page.click('#bar .rp.on [data-drop=objStyle]'); await page.locator('.menu .mi:has-text("Background Color")').dispatchEvent('click'); await page.locator('.menu[data-level="1"] .mi:has-text("Automatic")').click(); await until(page, () => M.e[0].bg === undefined);
    await page.click('#bar .rp.on [data-drop=objStyle]'); await page.locator('.menu .mi:has-text("Set Object Back to Submodel Defaults")').click(); await until(page, () => !M.e[0].fc && !M.e[0].ol && !M.e[0].ff);
    await close(app);
  });

  test('entity editing: Colors & Fonts > Colors lists the 34 roles, with Inherit from parent entity foreground on three', async () => {
    const { app, page } = await launch(tmp());
    await addEmpty(page); await nameEntity(page, 'Customer'); await page.evaluate(() => { const e = M.e[0]; e.a.push({ id: uid(), n: 'Name', t: 'CHAR(10)', pk: true }); commit(); draw(); });
    const r = await page.locator('#cv').boundingBox(); await page.mouse.click(r.x + r.width - 60, r.y + r.height - 60, { button: 'right' });
    { const it = page.locator('.menu .mi .ml', { hasText: /^Colors & Fonts…$/ }), b = await it.boundingBox(); await page.mouse.move(b.x + 5, b.y + 5); await it.click(); } // the pointer may rest on a submenu item of the long menu: move onto the item first await until(page, () => document.getElementById('cf').open);
    const names = await page.locator('#cf [data-cc=sel] option').allTextContents(); assert.strictEqual(names.length, 34); assert.ok(names[0].startsWith('Model Background') && names[1].startsWith('Entity Foreground') && names[33].startsWith('Entity Group Background'), names.join('|'));
    assert.strictEqual(await page.locator('#cf [data-cc=inh]').count(), 0, 'not on Model Background');
    await setColor(page, '#cf [data-cc=col]', '#e0f0e0'); await page.selectOption('#cf [data-cc=sel]', 'ef'); await setColor(page, '#cf [data-cc=col]', '#123456');
    await page.selectOption('#cf [data-cc=sel]', 'fpk'); assert.strictEqual(await page.locator('#cf [data-cc=inh]').count(), 1); await page.check('#cf [data-cc=inh]');
    await page.selectOption('#cf [data-cc=sel]', 'rl'); assert.strictEqual(await page.locator('#cf [data-cc=inh]').count(), 1); await page.selectOption('#cf [data-cc=sel]', 'dt');
    assert.ok(/not drawn here/.test(await page.locator('#cf [data-cc=sel] option:checked').textContent()));
    assert.strictEqual(await page.evaluate(() => M.colors), undefined, 'nothing changes before OK');
    await page.click('#cf-ok'); await until(page, () => !document.getElementById('cf').open);
    assert.deepStrictEqual(await page.evaluate(() => [M.colors, M.cinh]), [{ mb: '#e0f0e0', ef: '#123456' }, { fpk: true }]);
    assert.ok((await page.evaluate(() => document.querySelector('g[data-e] rect.box').getAttribute('style'))).includes('stroke:#123456'));
    assert.strictEqual(await page.evaluate(() => getComputedStyle(document.getElementById('cv')).backgroundColor), 'rgb(224, 240, 224)', 'Model Background');
    await close(app);
  });

  test('entity editing: Key Editor: Ignore changes?, Logical Only, Up/Down, Edit changes the type', async () => {
    const { app, page } = await launch(tmp());
    await addEmpty(page); await nameEntity(page, 'Customer');
    for (const n of ['Id', 'Email', 'Region']) await addAttribute(page, { n, pk: n === 'Id' });
    await page.click('#pn #ee-open'); await until(page, () => document.getElementById('ee').open); await page.click('#ee [data-et=keys]');
    await page.click('#ee [data-kadd]'); await until(page, () => document.getElementById('ke').open); await page.fill('#ke-n', 'Draft'); await page.click('#ke-cancel');
    assert.strictEqual(await page.locator('#reldel-q').textContent(), 'Ignore changes?'); await page.click('#reldel-no'); assert.strictEqual(await page.inputValue('#ke-n'), 'Draft');
    await page.click('#ke-cancel'); await page.click('#reldel-yes'); await until(page, () => !document.getElementById('ke').open);
    assert.strictEqual(await page.locator('#ee [data-krow]').count(), 1, 'only the primary key');
    await page.locator('#ee [data-kedit]').isDisabled().then(d => assert.strictEqual(d, true, 'Edit and Delete wait for a selected key'));
    await addKey(page, { n: 'AK_local', cols: ['Email'], lo: true }); await addKey(page, { n: 'AK_real', cols: ['Region'] });
    await page.locator('#ee [data-krow]').filter({ has: page.locator('td', { hasText: /^AK_real$/ }) }).click(); await page.click('#ee [data-kedit]'); await until(page, () => document.getElementById('ke').open);
    await page.check('#ke [data-ke=ie]'); await page.click('#ke-ok'); await until(page, () => !document.getElementById('ke').open);
    assert.deepStrictEqual(await page.locator('#ee [data-krow] td:nth-child(2)').allTextContents(), ['Primary Key', 'Alternate Key', 'Inversion Entry']);
    await page.locator('#ee [data-krow]').filter({ has: page.locator('td', { hasText: /^AK_local$/ }) }).click(); await page.click('#ee [data-kdel]'); assert.strictEqual(await page.locator('#ee [data-krow]').count(), 2);
    await addKey(page, { n: 'AK_local', cols: ['Email'], lo: true }); await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.deepStrictEqual(await page.evaluate(() => [M.e[0].ak.map(k => [k.n, !!k.lo]), M.e[0].idx.map(k => [k.n, k.uq, !!k.ie])]), [[['AK_local', true]], [['AK_real', false, true]]]);
    await close(app);
  });

  test('entity editing: Find Usages (Switch To, submodels only) and Compare Options trees of an entity and an attribute', async () => {
    const { app, page } = await launch(tmp());
    await addEmpty(page); await nameEntity(page, 'Customer'); await addEmpty(page); await nameEntity(page, 'Order');
    await page.evaluate(() => { const [c, o] = M.e; c.a.push({ id: uid(), n: 'Id', t: 'INT', pk: true }); o.a.push({ id: uid(), n: 'Id', t: 'INT', pk: true }); addRel(M, c.id, o.id); M.diagrams = [{ id: 'sa1', n: 'Sales', objs: [{ id: c.id, x: 0, y: 0 }] }]; commit(); sel = c.id; panel(); draw(); });
    await page.click('#pn #ee-open'); await until(page, () => document.getElementById('ee').open); await page.click('#ee [data-et=used]');
    assert.ok((await page.locator('#ee-body').textContent()).includes('Subject area Sales')); assert.strictEqual(await page.locator('#ee [data-swt]').count() >= 2, true);
    await page.check('#ee [data-uso]'); assert.deepStrictEqual(await page.locator('#ee ul.used li').allTextContents(), ['Subject area Sales ']);
    await page.uncheck('#ee [data-uso]'); await page.locator('#ee h4:has-text("column") + ul [data-swt]').first().click(); await until(page, () => !document.getElementById('ee').open);
    assert.strictEqual(await page.evaluate(() => M.e.find(e => e.n === 'Order').id === sel), true, 'Switch To selects the other entity');
    await page.click('#pn #ee-open'); await until(page, () => document.getElementById('ee').open); await page.click('#ee [data-et=cmp]');
    assert.deepStrictEqual(await page.locator('#ee-body .flags label').allTextContents().then(l => l.map(x => x.trim()).slice(0, 14)), ['Select/Deselect All', 'Notes', 'Definition', 'Constraints', 'Table Name', 'Entity Name', 'Owner Name', 'Object Permission', 'Naming Conventions', 'Freeze Names', 'Security Properties', 'Custom Properties', 'Lines', 'Logical Only']);
    await page.check('#ee [data-p="cx.nt"]'); await page.check('#ee [data-cxall]'); await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.strictEqual(await page.evaluate(() => Object.keys(M.e.find(e => e.n === 'Order').cx).length), 15, 'Select All ticks every property');
    await page.click('#pn #ee-open'); await until(page, () => document.getElementById('ee').open); await page.click('#ee [data-et=cmp]'); await page.check('#ee [data-p="cx.all"]');
    assert.strictEqual(await page.locator('#ee [data-p="cx.nt"]').isDisabled(), true, 'Do not compare object greys the properties'); await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.strictEqual(await page.evaluate(() => M.e.find(e => e.n === 'Order').cx.all), true);
    await page.click('#pn #ee-open'); await until(page, () => document.getElementById('ee').open); await page.click('#ee [data-et=attrs]'); await page.locator('#ee [data-ae="0"]').click(); await until(page, () => document.getElementById('ae').open);
    await page.click('#ae [data-aet="Compare Options"]'); assert.deepStrictEqual((await page.locator('#ae-sub .chk').allTextContents()).map(x => x.trim()), ['Do not compare object', 'Select/Deselect All', 'Datatype', 'Domain', 'Nullability', 'Identity', 'Identity Properties']);
    await page.check('#ae [data-ap="cx.nul"]'); await page.click('#ae [data-aet="Find Usages"]'); assert.ok((await page.locator('#ae-sub').textContent()).includes('Show only submodels that use this object'), 'the attribute has its own Find Usages list');
    await page.click('#ae-ok'); await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.deepStrictEqual(await page.evaluate(() => M.e.find(e => e.n === 'Order').a[0].cx), { nul: true });
    await close(app);
  });
};
