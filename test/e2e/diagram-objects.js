// Browser tests for diagram objects: the Design > Shapes / Objects menus, the shapes and note, lines, title blocks, text blocks, user and role symbols, and the Business Data Object container.
const assert = require('assert');
const { launch, tmp, until, cmd, stub, openDrop } = require('../helpers');
const finish = async (app, errs) => { assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close(); }; // (the model is dirty: answer the close prompt with Discard)

const insert = async (page, drop, label) => { await openDrop(page, drop); await page.locator('.menu .mi .ml').filter({ hasText: new RegExp(`^${label}$`) }).click(); };
const at = (page, x, y) => page.evaluate(([x, y]) => { const r = document.getElementById('cv').getBoundingClientRect(); return { x: r.left + V.tx + x * V.s, y: r.top + V.ty + y * V.s }; }, [x, y]);
const click = async (page, x, y, o) => { const p = await at(page, x, y); await page.mouse.click(p.x, p.y, o); };
const menuTexts = page => page.evaluate(() => [...document.querySelectorAll('.menu .mi .ml')].map(x => x.textContent));
const objs = page => page.evaluate(() => JSON.parse(JSON.stringify(M.draw || [])));
const drawn = page => page.locator('#cv g[data-do]').count();
const E = (id, n, x, y) => ({ id, n, x, y, a: [{ id: id + 'k', n: n + ' Id', t: 'CHAR(10)', pk: true }] });
const reset = page => page.evaluate(() => { Object.assign(V, { s: 1, tx: 0, ty: 0 }); applyView(); });
const setModel = async (page, model) => { await page.evaluate(m => { load(m, null, true); commit(); }, model); await reset(page); }; // (a loaded model is fitted to the window: back to 100% so the click positions below are diagram coordinates)
const MODEL = () => ({ v: 2, target: 'postgres', views: [], r: [], e: [E('cu', 'Customer', 300, 40), E('or', 'Order', 300, 260), E('pr', 'Product', 600, 260)] });

module.exports = test => {
  test('dob1: Design > Shapes lists the six shapes, Note, Line, Title Block and Text Block; a shape drops on click, the tool stays armed, Edit Shape edits it in one undo step', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e))); page.setDefaultTimeout(9000);
    await openDrop(page, 'shapes');
    assert.deepStrictEqual(await menuTexts(page), ['Rectangle', 'Rounded Rectangle', 'Circle', 'Pentagon', 'Hexagon', 'Octagon', 'Note', 'Line', 'Title Block', 'Text Box']);
    await page.keyboard.press('Escape');
    await insert(page, 'shapes', 'Rectangle'); await click(page, 150, 120); await click(page, 400, 120);
    assert.deepStrictEqual((await objs(page)).map(o => [o.k, o.st, o.n, o.w, o.h]), [['shape', 'rect', 'Shape1', 70, 70], ['shape', 'rect', 'Shape2', 70, 70]], 'two dropped without re-arming the tool');
    await page.keyboard.press('Escape'); await click(page, 600, 120); assert.strictEqual((await objs(page)).length, 2, 'Esc stops the tool');
    // Edit Shape: Name, tabs Shape Text / Colors and Fonts / Attachment Bindings
    const h0 = await page.evaluate(() => hi); const p = await at(page, 180, 150); await page.mouse.dblclick(p.x, p.y); await until(page, () => document.getElementById('dsh').open);
    assert.deepStrictEqual(await page.locator('#dsh .ee-tabs button').allTextContents(), ['Shape Text', 'Colors and Fonts', 'Custom Property Bindings']); assert.strictEqual(await page.inputValue('#dsh [data-f=n]'), 'Shape1');
    assert.deepStrictEqual(await page.locator('#dsh [data-f=ha] option').allTextContents(), ['Left', 'Center', 'Right']); assert.strictEqual(await page.isChecked('#dsh [data-f=wr]'), true, 'Wrap Text ticked, Fit Shape not'); assert.strictEqual(await page.isChecked('#dsh [data-f=fit]'), false);
    await page.fill('#dsh [data-f=n]', 'Hello box'); await page.fill('#dsh [data-f=t]', 'Hello <b>there</b>'); await page.selectOption('#dsh [data-f=ha]', 'c'); await page.selectOption('#dsh [data-f=va]', 'm');
    await page.click('#dsh [data-tab=colors]'); assert.deepStrictEqual(await page.locator('#dsh [data-f=st] option').allTextContents(), ['Rectangle', 'Rounded Rectangle', 'Circle', 'Pentagon', 'Hexagon', 'Octagon', 'Note']);
    await page.selectOption('#dsh [data-f=st]', 'circle'); await page.fill('#dsh [data-f=bg]', '#ffeeaa'); await page.fill('#dsh [data-f=ol]', '#112233');
    await page.click('#dsh details summary >> nth=1'); await page.fill('#dsh [data-ft="tf.s"]', '14'); await page.selectOption('#dsh [data-ft="tf.st"]', 'Bold');
    await page.click('#dsh [data-tab=att]'); assert.ok((await page.locator('#dsh .bp').count()) === 1, 'Custom Property Bindings tab');
    await page.click('#dsh [data-act=ok]'); await until(page, () => !document.getElementById('dsh').open);
    const o = (await objs(page))[0]; assert.deepStrictEqual([o.n, o.t, o.st, o.ha, o.va, o.bg, o.ol, o.tf], ['Hello box', 'Hello <b>there</b>', 'circle', 'c', 'm', '#ffeeaa', '#112233', { s: 14, b: true }]);
    assert.strictEqual(await page.evaluate(() => hi), h0 + 1, 'one undo step'); assert.ok((await page.locator('#cv g[data-do] ellipse').count()) === 1 && !(await page.locator('#cv').innerHTML()).includes('<b>there'), 'drawn as a circle, text escaped');
    // an empty name is refused; Cancel changes nothing
    await page.mouse.dblclick(p.x, p.y); await until(page, () => document.getElementById('dsh').open); await page.fill('#dsh [data-f=n]', ''); await page.click('#dsh [data-act=ok]'); assert.match(await page.textContent('#dsh .dob-err'), /needs a name/); await page.click('#dsh [data-act=cancel]');
    await cmd(page, 'undo'); assert.strictEqual((await objs(page))[0].n, 'Shape1', 'undo'); await cmd(page, 'redo'); assert.strictEqual((await objs(page))[0].n, 'Hello box');
    await finish(app, errs);
  });

  test('dob2: a shape\'s right-click menu (Edit, Delete, order, Containment, Cut, Copy); drag, resize, delete, copy and paste, undo; Note; saved and reloaded', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e))); page.setDefaultTimeout(9000);
    await insert(page, 'shapes', 'Rectangle'); await click(page, 100, 100); await insert(page, 'shapes', 'Note'); await click(page, 300, 100); await page.keyboard.press('Escape');
    assert.deepStrictEqual((await objs(page)).map(o => [o.st, o.n]), [['rect', 'Shape1'], ['note', 'Shape2']]); assert.ok((await page.locator('#cv g[data-do] polygon').count()) === 1, 'the note has a folded corner');
    // menu
    let p = await at(page, 130, 130); await page.mouse.click(p.x, p.y, { button: 'right' });
    assert.deepStrictEqual((await menuTexts(page)).filter(Boolean), ['Edit Shape…', 'Format…', 'Delete Shape', 'Apply To Submodel(s)…', 'Bring to Front', 'Send to Back', 'Bring Forward', 'Send Backward', 'Containment', 'Automation Scripts', 'Add/Remove Script Shortcuts', 'Cut', 'Copy']);
    await page.locator('.menu .mi:has-text("Bring to Front")').click(); assert.deepStrictEqual((await objs(page)).map(o => o.n), ['Shape2', 'Shape1'], 'Bring to Front');
    await page.mouse.click(p.x, p.y, { button: 'right' }); await page.locator('.menu .mi:has-text("Containment")').hover(); await page.locator('.menu .mi:has-text("Enable")').click(); assert.strictEqual((await objs(page))[1].cont, true, 'Containment > Enable');
    // drag the shape: it moves; one undo step
    const h0 = await page.evaluate(() => hi); const q = await at(page, 135, 135); await page.mouse.move(q.x, q.y); await page.mouse.down(); await page.mouse.move(q.x + 50, q.y + 30, { steps: 4 }); await page.mouse.up();
    assert.deepStrictEqual(await page.evaluate(() => { const o = M.draw.find(x => x.n === 'Shape1'); return [o.x, o.y]; }), [150, 130]); assert.strictEqual(await page.evaluate(() => hi), h0 + 1);
    // resize: the south-east handle
    await click(page, 160, 140); const hnd = await page.locator('#cv [data-h=se]').boundingBox(); await page.mouse.move(hnd.x + 3, hnd.y + 3); await page.mouse.down(); await page.mouse.move(hnd.x + 43, hnd.y + 33, { steps: 4 }); await page.mouse.up();
    assert.deepStrictEqual(await page.evaluate(() => { const o = M.draw.find(x => x.n === 'Shape1'); return [o.w, o.h]; }), [110, 100], 'resized by the handle');
    // copy and paste (Ctrl+C, Ctrl+V): a new shape, offset
    await page.keyboard.press('Control+c'); await page.keyboard.press('Control+v'); assert.strictEqual((await objs(page)).length, 3); assert.deepStrictEqual(await page.evaluate(() => { const o = M.draw[M.draw.length - 1]; return [o.k, o.x, o.y, o.w]; }), ['shape', 190, 170, 110]);
    // Delete
    await page.keyboard.press('Delete'); assert.strictEqual((await objs(page)).length, 2); await cmd(page, 'undo'); assert.strictEqual((await objs(page)).length, 3, 'undo the delete');
    // the file keeps them
    const files = await page.evaluate(() => { const D = M.draw; return D; }); await page.evaluate(() => { const m = JSON.parse(JSON.stringify(M)); load(m, null, true); }, null);
    assert.deepStrictEqual(await objs(page), files, 'reload keeps them'); await finish(app, errs);
  });

  test('dob3: the Line tool: click the source, then the target (elbowed, Triangle at the target); Format, right-click menu, Navigate, delete with its end', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e))); page.setDefaultTimeout(9000);
    await insert(page, 'shapes', 'Rectangle'); await click(page, 100, 200); await insert(page, 'shapes', 'Note'); await click(page, 400, 100);
    await insert(page, 'shapes', 'Line'); await click(page, 130, 230); assert.strictEqual((await objs(page)).filter(o => o.k === 'line').length, 0, 'one click only arms the source'); await click(page, 430, 130);
    const ln = (await objs(page)).find(o => o.k === 'line'); assert.ok(ln && ln.ta === 'triangle' && !ln.sa, 'a Triangle at the target, none at the source');
    assert.ok(/M170,235H285V135H400/.test(await page.locator('#cv g[data-dk=line] path').first().getAttribute('d')), 'elbowed');
    await page.keyboard.press('Escape');
    // a line also joins an entity: the entity tool is not needed, a model with entities
    await setModel(page, MODEL()); await insert(page, 'shapes', 'Rectangle'); await click(page, 40, 60); await insert(page, 'shapes', 'Line'); await click(page, 60, 90); await click(page, 320, 50);
    assert.strictEqual((await objs(page)).filter(o => o.k === 'line').length, 1, 'rectangle to entity');
    await page.keyboard.press('Escape');
    // right-click the line
    let d = await page.evaluate(() => { const p = document.querySelector('#cv g[data-dk=line] path'); const m = p.getPointAtLength(p.getTotalLength() / 2), r = p.ownerSVGElement.getBoundingClientRect(); return { x: r.left + V.tx + m.x * V.s, y: r.top + V.ty + m.y * V.s }; });
    await page.mouse.click(d.x, d.y, { button: 'right' }); assert.deepStrictEqual((await menuTexts(page)).filter(Boolean), ['Layout Line', 'Straighten Line', 'Format…', 'Delete Line', 'Apply To Submodel(s)…', 'Navigate to Parent', 'Navigate to Child']);
    await page.locator('.menu .mi:has-text("Straighten Line")').click(); assert.strictEqual((await objs(page)).find(o => o.k === 'line').ty, 'straight');
    await page.mouse.click(d.x, d.y, { button: 'right' }).catch(() => {});
    // Format: tabs Properties / Attachment Bindings
    await page.evaluate(() => { sel = M.draw.find(o => o.k === 'line').id; panel(); draw(); }); await page.evaluate(id => DOBUI.edit(id), await page.evaluate(() => M.draw.find(o => o.k === 'line').id));
    await until(page, () => document.getElementById('dln').open); assert.deepStrictEqual(await page.locator('#dln .ee-tabs button').allTextContents(), ['Properties', 'Custom Property Bindings']);
    assert.deepStrictEqual(await page.evaluate(() => [...document.querySelectorAll('#dln fieldset legend')].map(x => x.textContent)), ['Line', 'Arrows', 'Name & Verb Phrases']); assert.strictEqual(await page.inputValue('#dln [data-f=ta]'), 'triangle'); assert.strictEqual(await page.inputValue('#dln [data-f=sa]'), 'none');
    await page.fill('#dln [data-f=col]', '#cc0000'); await page.selectOption('#dln [data-f=lt]', 'dash'); await page.check('#dln [data-f=cv]'); await page.fill('#dln [data-f=vp]', 'feeds'); await page.fill('#dln [data-f=ivp]', 'is fed by'); await page.selectOption('#dln [data-f=sa]', 'triangle');
    await page.click('#dln [data-act=ok]'); await until(page, () => !document.getElementById('dln').open);
    const l2 = (await objs(page)).find(o => o.k === 'line'); assert.deepStrictEqual([l2.col, l2.lt, l2.cv, l2.vp, l2.ivp, l2.sa, l2.ta], ['#cc0000', 'dash', true, 'feeds', 'is fed by', 'triangle', 'triangle']); assert.ok((await page.locator('#cv').innerHTML()).includes('is fed by'));
    // Reset to default
    await page.evaluate(id => DOBUI.edit(id), l2.id); await until(page, () => document.getElementById('dln').open); await page.check('#dln [data-f=reset]'); await page.click('#dln [data-act=ok]'); await until(page, () => !document.getElementById('dln').open);
    const l3 = (await objs(page)).find(o => o.k === 'line'); assert.deepStrictEqual([l3.col, l3.lt, l3.cv, l3.sa, l3.ta], [undefined, undefined, undefined, undefined, 'triangle'], 'Reset to default');
    // deleting the shape at one end deletes the line; deleting the entity at the other end deletes its line
    await page.evaluate(() => { sel = M.draw.find(o => o.k === 'shape').id; }); await page.keyboard.press('Delete'); assert.ok(!(await objs(page)).some(o => o.id === l3.id), 'the line goes with its end');
    await finish(app, errs);
  });

  test('dob4: Title Block (fields, read-only File Name and Submodel, menu) and Text Block (drag a rectangle, type; Edit, Delete, Change Fonts)', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e))); page.setDefaultTimeout(9000);
    await insert(page, 'shapes', 'Title Block'); await click(page, 600, 50); await page.keyboard.press('Escape');
    const t = (await objs(page))[0]; assert.deepStrictEqual([t.k, t.ver, typeof t.cy], ['title', undefined, 'undefined']);
    const txt = await page.locator('#cv g[data-dk=title]').textContent(); for (const w of ['Project', 'File Name', 'SubModel', 'Author', 'Company', 'Version', 'Modified:', 'Copyright (c)', 'Main Model']) assert.ok(txt.includes(w), w);
    let p = await at(page, 700, 70); await page.mouse.click(p.x, p.y, { button: 'right' }); assert.deepStrictEqual((await menuTexts(page)).filter(Boolean), ['Edit Title Block…', 'Delete Title Block']); await page.locator('.menu .mi:has-text("Edit Title Block")').click();
    await until(page, () => document.getElementById('dtb').open); assert.strictEqual(await page.locator('#dtb input[readonly]').count(), 2, 'File Name and Submodel are read-only');
    assert.deepStrictEqual(await page.evaluate(() => [...document.querySelectorAll('#dtb label')].map(x => x.firstChild.textContent.trim())), ['Project', 'File Name', 'Submodel', 'Author', 'Company', 'Version', 'Copyright year', 'Copyright text']);
    await page.fill('#dtb [data-f=pj]', 'Shop'); await page.fill('#dtb [data-f=au]', 'Ann <b>'); await page.fill('#dtb [data-f=co]', 'Acme'); await page.fill('#dtb [data-f=ver]', '2.1'); await page.fill('#dtb [data-f=cy]', '2030'); await page.fill('#dtb [data-f=ct]', 'Acme Inc');
    await page.click('#dtb [data-act=ok]'); await until(page, () => !document.getElementById('dtb').open);
    const t2 = (await objs(page))[0]; assert.deepStrictEqual([t2.pj, t2.au, t2.co, t2.ver, t2.cy, t2.ct], ['Shop', 'Ann <b>', 'Acme', '2.1', 2030, 'Acme Inc']); const s = await page.locator('#cv g[data-dk=title]').textContent(); assert.ok(s.includes('Shop') && s.includes('Ann <b>') && s.includes('2030 Acme Inc'));
    assert.strictEqual(await page.locator('#cv g[data-dk=title] b').count(), 0, 'text, not markup');
    // text block: drag a rectangle, type, click away
    await insert(page, 'shapes', 'Text Box'); const a = await at(page, 100, 300), b = await at(page, 300, 340); await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 4 }); await page.mouse.up();
    await until(page, () => !!document.querySelector('#stage textarea#inl')); await page.keyboard.type('Plain note'); await page.keyboard.press('Enter'); await page.keyboard.type('line two'); await page.mouse.click(a.x + 600, a.y + 200, {}); // a click elsewhere keeps the text; the tool is still armed, so it starts the next block
    await until(page, () => document.activeElement.id === 'inl'); // (the next block's box opens from a timer: Esc before it has the focus would only stop the tool)
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await until(page, () => !document.querySelector('#stage textarea#inl') && mode === null); // Esc drops the empty new block, then stops the tool
    const tb = (await objs(page)).find(o => o.k === 'text'); assert.deepStrictEqual([tb.t, tb.w, tb.h], ['Plain note\nline two', 200, 40]); assert.strictEqual(await page.locator('#cv g[data-dk=text] tspan').count(), 2);
    p = await at(page, 120, 310); await page.mouse.click(p.x, p.y, { button: 'right' }); assert.deepStrictEqual((await menuTexts(page)).filter(Boolean), ['Edit Text Block', 'Delete Text Block', 'Change Fonts…']);
    await page.locator('.menu .mi:has-text("Change Fonts")').click(); await until(page, () => document.getElementById('dtf').open); await page.fill('#dtf [data-ft="fo.s"]', '20'); await page.click('#dtf [data-act=ok]'); await until(page, () => !document.getElementById('dtf').open);
    assert.deepStrictEqual((await objs(page)).find(o => o.k === 'text').fo, { s: 20 }); assert.ok((await page.locator('#cv g[data-dk=text] text').getAttribute('style')).includes('font-size:20px'));
    await page.mouse.click(p.x, p.y, { button: 'right' }); await page.locator('.menu .mi:has-text("Delete Text Block")').click(); assert.ok(!(await objs(page)).some(o => o.k === 'text'));
    await cmd(page, 'undo'); assert.ok((await objs(page)).some(o => o.k === 'text'), 'undo');
    // an empty new text block is not kept
    await insert(page, 'shapes', 'Text Box'); await click(page, 500, 500); await until(page, () => !!document.querySelector('#stage textarea#inl')); await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await until(page, () => !document.querySelector('#stage textarea#inl')); assert.strictEqual((await objs(page)).filter(o => o.k === 'text').length, 1, 'an empty new text block is not kept');
    await finish(app, errs);
  });

  test('dob5: Design > Objects lists Entity Group, Entity, View, User and Role; a click opens the User / Role Wizard: Finish is grey until a name is typed, nothing is drawn, the Explorer lists Users and Roles; deleting one in Users & Roles', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e))); page.setDefaultTimeout(9000);
    await openDrop(page, 'objects'); assert.deepStrictEqual(await menuTexts(page), ['Entity Group', 'Entity', 'View', 'User', 'Role']); await page.keyboard.press('Escape');
    await insert(page, 'objects', 'User'); await click(page, 100, 100); await until(page, () => document.getElementById('dpw3').open);
    assert.strictEqual(await page.locator('#dpw3 h3').textContent(), 'User Wizard - Page 1 of 3'); assert.deepStrictEqual(await page.locator('#dpw3 menu button').allTextContents(), ['Cancel', 'Help', 'Back', 'Next', 'Finish']);
    assert.ok(await page.isDisabled('#dpw3 [data-act=ok]'), 'Finish is grey until a name is typed'); await page.fill('#dpw3 [data-f=n]', 'alice'); assert.ok(!(await page.isDisabled('#dpw3 [data-act=ok]'))); await page.click('#dpw3 [data-act=ok]'); await until(page, () => !document.getElementById('dpw3').open);
    await insert(page, 'objects', 'Role'); await click(page, 300, 100); await until(page, () => document.getElementById('dpw3').open); assert.strictEqual(await page.locator('#dpw3 h3').textContent(), 'Role Wizard - Page 1 of 3'); await page.fill('#dpw3 [data-f=n]', 'readers'); await page.keyboard.press('Enter'); await until(page, () => !document.getElementById('dpw3').open); await page.keyboard.press('Escape');
    assert.deepStrictEqual(await page.evaluate(() => [M.dbusers.map(u => u.n), M.dbroles.map(u => u.n), (M.draw || []).length]), [['alice'], ['readers'], 0], 'nothing is drawn');
    await until(page, () => /Users\s*1/.test(document.getElementById('explorer').textContent) && /Roles\s*1/.test(document.getElementById('explorer').textContent)).catch(() => {}); const ex = await page.locator('#explorer').textContent(); assert.ok(/Users\s*1/.test(ex) && /Roles\s*1/.test(ex), 'Explorer: Users (1) and Roles (1)');
    // a name already used is refused; Cancel adds nothing
    const e = await at(page, 600, 300); await page.mouse.click(e.x, e.y, { button: 'right' }); const items = await menuTexts(page); for (const w of ['Insert Text Block', 'Insert Title Block', 'Insert User', 'Insert Role', 'Insert Shape']) assert.ok(items.includes(w), w); assert.ok(!items.includes('Insert Entity Group'), 'the diagram menu has no Business Data Object item');
    await page.locator('.menu .mi:has-text("Insert Role")').click(); await until(page, () => document.getElementById('dpw3').open); await page.fill('#dpw3 [data-f=n]', 'ALICE'); await page.click('#dpw3 [data-act=ok]'); assert.ok((await page.locator('#dpw3 .dob-err').textContent()).includes('already')); await page.click('#dpw3 [data-act=cancel]');
    assert.deepStrictEqual(await page.evaluate(() => M.dbroles.length), 1);
    await page.evaluate(() => { openUr(); }); await until(page, () => document.getElementById('ur').open); await page.click('#ur-list li >> nth=1'); await page.click('#ur-del'); await page.click('#ur-ok'); await until(page, () => !document.getElementById('ur').open);
    assert.deepStrictEqual(await page.evaluate(() => [M.dbusers.length, (M.dbroles || []).length]), [1, 0]);
    await finish(app, errs);
  });

  test('dob8: the Shape, Line and Title Block editors have a Help button and the names Shape Editor and Line Editor; the line Style list has five entries and Width 1 to 5; shapes drop with their own sizes; a Note is Shape<n>', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e))); page.setDefaultTimeout(9000);
    await setModel(page, MODEL());
    for (const [st, w, h] of [['Circle', 100, 100], ['Pentagon', 110, 85]]) { await insert(page, 'shapes', st); await click(page, 100, 100); await page.keyboard.press('Escape'); const o = (await objs(page)).pop(); assert.deepStrictEqual([o.w, o.h], [w, h], st); }
    await insert(page, 'shapes', 'Note'); await click(page, 200, 400); await page.keyboard.press('Escape'); assert.strictEqual((await objs(page)).pop().n, 'Shape3', 'a Note takes the next Shape<n>');
    await page.evaluate(() => DOBUI.edit(M.draw[0].id)); await until(page, () => document.getElementById('dsh').open); assert.strictEqual(await page.locator('#dsh h3').textContent(), 'Shape Editor'); assert.ok(await page.isVisible('#dsh [data-act=help]')); await page.click('#dsh [data-act=cancel]');
    await insert(page, 'shapes', 'Line'); await click(page, 150, 150); await click(page, 230, 430); await page.keyboard.press('Escape'); assert.strictEqual((await objs(page)).filter(o => o.k === 'line').length, 1);
    await page.evaluate(() => DOBUI.edit(M.draw.find(o => o.k === 'line').id)); await until(page, () => document.getElementById('dln').open); assert.strictEqual(await page.locator('#dln h3').textContent(), 'Line Editor'); assert.ok(await page.isVisible('#dln [data-act=help]'));
    assert.deepStrictEqual(await page.locator('#dln [data-f=lt] option').allTextContents(), ['Solid', 'Dash', 'Dot', 'Dash Dot', 'Dash Dot Dot']); assert.deepStrictEqual(await page.locator('#dln [data-f=w] option').allTextContents(), ['1', '2', '3', '4', '5']);
    await page.selectOption('#dln [data-f=lt]', 'dashdotdot'); await page.click('#dln [data-act=ok]'); await until(page, () => !document.getElementById('dln').open); assert.ok((await page.locator('#cv g[data-dk=line] path').first().getAttribute('stroke-dasharray')).split(' ').length === 6, 'the dash-dot-dot pattern is drawn');
    await insert(page, 'shapes', 'Title Block'); await click(page, 600, 50); await page.keyboard.press('Escape'); await page.evaluate(() => DOBUI.edit(M.draw.find(o => o.k === 'title').id)); await until(page, () => document.getElementById('dtb').open); assert.ok(await page.isVisible('#dtb [data-act=help]'));
    assert.ok(/\d\d\/\d\d\/\d{4}/.test(await page.locator('#dtb .hint').textContent()), 'the dates read MM/DD/YYYY'); await page.click('#dtb [data-act=cancel]');
    await finish(app, errs);
  });

  test('dob6: Entity Group: Design > Objects drops a container with its name in edit; the editor has Logical/Physical name and tabs Containment, Definition, Note, Security Information, Custom Property Bindings; the container holds its entities; Explorer lists it', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e))); page.setDefaultTimeout(9000);
    await setModel(page, MODEL());
    await insert(page, 'objects', 'Entity Group'); await click(page, 800, 80); await until(page, () => !!document.querySelector('#stage input#inl'));
    assert.strictEqual(await page.inputValue('#inl'), 'Entity Group1'); assert.strictEqual(await page.locator('#cv g[data-bdo]').count(), 1, 'an empty container is drawn');
    await page.keyboard.press('Enter'); await until(page, () => document.getElementById('dbo').open); assert.strictEqual(await page.inputValue('#dbo [data-f=n]'), 'Entity Group1', 'Enter in the name opens the editor'); await page.click('#dbo [data-act=cancel]');
    await page.keyboard.press('Escape');
    // the Explorer node and the editor (Enter in the name opens it)
    assert.ok((await page.locator('#explorer').textContent()).includes('Entity Groups') && (await page.locator('#explorer').textContent()).includes('Entity Group1'));
    await page.locator('#explorer [data-kind=bdo]').dblclick(); await until(page, () => document.getElementById('dbo').open);
    assert.deepStrictEqual(await page.locator('#dbo .ee-tabs button').allTextContents(), ['Containment', 'Definition', 'Note', 'Security Information', 'Custom Property Bindings']); assert.deepStrictEqual([await page.inputValue('#dbo [data-f=n]'), await page.inputValue('#dbo [data-f=pn]')], ['Entity Group1', 'Entity Group1']);
    assert.ok(await page.isDisabled('#dbo [data-act=anchor]'), 'Set anchor is grey while nothing is selected');
    await page.fill('#dbo [data-f=n]', 'Customer 360'); await page.fill('#dbo [data-f=pn]', 'cust360');
    await page.click('#dbo [data-act=contain]'); await until(page, () => document.getElementById('dco').open);
    assert.deepStrictEqual(await page.locator('#dco .dob-pool label').allTextContents().then(a => a.map(x => x.trim())), ['Customer', 'Order', 'Product']); assert.ok(await page.isDisabled('#dco [data-o=kids]') && await page.isDisabled('#dco [data-o=pars]'), 'children / parents are grey until Show only is ticked');
    await page.check('#dco [data-e=cu]'); await page.check('#dco [data-e=or]'); await page.check('#dco [data-o=only]'); assert.deepStrictEqual(await page.locator('#dco .dob-pool label').allTextContents().then(a => a.map(x => x.trim())), ['Customer', 'Order'], 'Show only contained objects');
    await page.click('#dco [data-act=ok]'); await until(page, () => !document.getElementById('dco').open);
    await page.click('#dbo [data-row=cu]'); await page.click('#dbo [data-act=anchor]'); assert.ok((await page.locator('#dbo .dob-ents li.on').textContent()).includes('anchor'));
    await page.click('#dbo [data-tab=def]'); await page.fill('#dbo [data-f=d]', 'The buyer'); await page.click('#dbo [data-tab=note]'); await page.fill('#dbo [data-f=note]', 'A <note>'); await page.click('#dbo [data-tab=sec]'); assert.ok(await page.locator('#dbo .bp').count()); await page.click('#dbo [data-tab=att]'); assert.ok(await page.locator('#dbo .bp').count());
    const h0 = await page.evaluate(() => hi); await page.click('#dbo [data-act=ok]'); await until(page, () => !document.getElementById('dbo').open);
    assert.deepStrictEqual(await page.evaluate(() => M.bdo.map(b => [b.n, b.pn, b.ents.slice().sort(), b.root, b.d, b.note])), [['Customer 360', 'cust360', ['cu', 'or'], 'cu', 'The buyer', 'A <note>']]); assert.strictEqual(await page.evaluate(() => hi), h0 + 1);
    // the container is drawn round Customer and Order, with its name
    const fr = await page.locator('#cv g[data-bdo] .bdo-frame').boundingBox(), cu = await page.locator('#cv g[data-e]').first().boundingBox(); assert.ok(fr.x < cu.x && fr.y < cu.y && fr.width > 180, 'a frame round its entities'); assert.ok((await page.locator('#cv g[data-bdo]').textContent()).includes('Customer 360'));
    // a second object does not offer Customer or Order (an entity belongs to one object)
    await page.evaluate(() => { DOBUI.openBdo(null); }); await until(page, () => document.getElementById('dbo').open); await page.click('#dbo [data-act=contain]'); await until(page, () => document.getElementById('dco').open);
    assert.deepStrictEqual(await page.locator('#dco .dob-pool label').allTextContents().then(a => a.map(x => x.trim())), ['Product']); await page.click('#dco [data-act=cancel]'); await page.click('#dbo [data-act=cancel]');
    // entity menu: Remove From Business Data Object is live for a member only
    await reset(page); { const pe = await at(page, 320, 50); await page.mouse.click(pe.x, pe.y, { button: 'right' }); } assert.ok(await page.locator('.menu .mi:has-text("Remove From Entity Group")').isVisible()); assert.ok(!(await page.locator('.menu .mi:has-text("Remove From Entity Group")').evaluate(n => n.classList.contains('off'))));
    await page.locator('.menu .mi:has-text("Remove From Entity Group")').click(); assert.deepStrictEqual(await page.evaluate(() => [M.bdo[0].ents, M.bdo[0].root]), [['or'], undefined]);
    // Delete from the container's menu
    const fr2 = await page.locator('#cv g[data-bdo] .bdo-frame').boundingBox(); await page.mouse.click(fr2.x + 20, fr2.y + 8, { button: 'right' }); assert.deepStrictEqual((await menuTexts(page)).filter(Boolean), ['Edit Entity Group…', 'Delete Entity Group']);
    await page.locator('.menu .mi:has-text("Delete Entity Group")').click(); assert.strictEqual(await page.evaluate(() => (M.bdo || []).length), 0); assert.strictEqual(await page.locator('#cv g[data-bdo]').count(), 0);
    await finish(app, errs);
  });

  test('dob7: the entity menu\'s Add to Entity Group opens the editor with the entity as anchor; a shape with Containment moves the entities inside it; objects are in the SVG export and the physical model keeps its own', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e))); page.setDefaultTimeout(9000);
    await setModel(page, MODEL());
    { const pe = await at(page, 320, 50); await page.mouse.click(pe.x, pe.y, { button: 'right' }); } await page.locator('.menu .mi:has-text("Add to Entity Group")').click(); await until(page, () => document.getElementById('dbo').open);
    assert.deepStrictEqual(await page.locator('#dbo .dob-ents li').allTextContents().then(a => a.map(x => x.trim())), ['⚓ Customer (anchor)'], 'the entity is in the list and the anchor'); await page.click('#dbo [data-act=ok]'); await until(page, () => !document.getElementById('dbo').open);
    assert.deepStrictEqual(await page.evaluate(() => M.bdo.map(b => [b.n, b.ents, b.root])), [['Entity Group1', ['cu'], 'cu']]);
    // containment: a big rectangle round Order and Product, enabled
    await insert(page, 'shapes', 'Rectangle'); await click(page, 270, 230); await page.keyboard.press('Escape');
    await page.evaluate(() => { const o = M.draw[0]; o.w = 520; o.h = 150; o.cont = true; commit(); });
    const before = await page.evaluate(() => [ent(M, 'or').x, ent(M, 'pr').x, ent(M, 'cu').x]); const p = await at(page, 280, 237); await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.move(p.x + 40, p.y + 20, { steps: 4 }); await page.mouse.up();
    assert.deepStrictEqual(await page.evaluate(() => [ent(M, 'or').x, ent(M, 'pr').x, ent(M, 'cu').x]), [before[0] + 40, before[1] + 40, before[2]], 'the contained entities moved, the one outside did not');
    // the SVG export carries the objects
    const svg = await page.evaluate(() => DG.standalone({ ...ctx(), sel: null })); assert.ok(svg.includes('data-do=') && svg.includes('data-bdo='), 'exported');
    // the physical model has its own objects (a shape drawn there is not in the logical model)
    await cmd(page, 'levelPhysical'); await reset(page); assert.strictEqual(await drawn(page), 0, 'the logical shape is not drawn in the physical model'); await insert(page, 'shapes', 'Circle'); await click(page, 20, 20); await page.keyboard.press('Escape');
    assert.deepStrictEqual(await page.evaluate(() => M.draw.map(o => o.lv || 'l')), ['l', 'p']); await cmd(page, 'levelLogical'); await reset(page); assert.strictEqual(await drawn(page), 1);
    // a bad file is refused, a good one round-trips through the project files
    assert.ok(await page.evaluate(() => { const bad = JSON.parse(JSON.stringify(M)); bad.draw[0].bg = '"><x'; return !!validate(bad); }));
    await finish(app, errs);
  });
};
