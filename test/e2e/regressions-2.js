// Display Options, Colors & Fonts, title blocks, the diagram and drawing-object menus, the Line Editor, subtype group Comments and the User / Role Wizards.
const assert = require('assert');
const { launch, stub, tmp, until, cmd, openDisplay } = require('../helpers');

const ENT = (id, n, x, y) => ({ id, n, x, y, a: [{ id: id + '1', n: n + ' Id', t: 'CHAR(10)', pk: true }] });
const MODEL = (more = []) => ({ v: 2, target: 'postgres', views: [], e: [ENT('p', 'Alpha', 80, 60), ENT('c', 'Beta', 440, 140), ...more], r: [{ id: 'r1', p: 'p', c: 'c', ident: false, card: '1:N', opt: false }] });
const setModel = (page, model) => page.evaluate(m => { load(m, null, true); }, model);
const close = async (app, page, errs) => { assert.deepStrictEqual(errs, [], errs.join('\n')); await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
const open = async () => { const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e))); page.setDefaultTimeout(9000); return { app, page, errs }; };

module.exports = test => {
  test('Display Options entity tab: Display Table Names and Display Column Names draw "name (other name)", the rest are live', async () => {
    const { app, page, errs } = await open();
    await setModel(page, MODEL());
    const text = () => page.locator('#cv').textContent();
    assert.ok(!(await text()).includes('Alpha (Alpha)'));
    await openDisplay(page); await page.click('#dsp [data-dt=entity]');
    assert.strictEqual(await page.locator('#dsp #dsp-opts label.off').count(), 2, 'only the two value sub-options are grey');
    await page.check('#dsp [data-o=tnames]'); await page.check('#dsp [data-o=cnames]'); await page.check('#dsp [data-o=cprop]');
    assert.strictEqual(await page.locator('#dsp [data-o=cpval]').isDisabled(), false, 'a sub-option follows its parent');
    await page.click('#dsp-ok'); await until(page, () => !document.getElementById('dsp').open);
    const t = await text(); assert.ok(t.includes('Alpha (Alpha)') && t.includes('Beta (Beta)') && t.includes('Alpha Id (Alpha Id)'), 'the other name follows in brackets, also when both are equal: ' + t.slice(0, 200));
    await close(app, page, errs);
  });

  test('Colors & Fonts: every role but one has a sample; All Diagram Objects gives one font to every role', async () => {
    const { app, page, errs } = await open();
    await setModel(page, MODEL());
    await page.evaluate(() => openFonts()); await until(page, () => document.getElementById('cf').open);
    const caps = await page.locator('#cf [data-cc=sel] option').allTextContents();
    assert.deepStrictEqual(caps.filter(t => /not drawn here/.test(t)).map(t => t.replace(/ \(not.*/, '')), ['Dimensional Type Label'], 'only the role without a sample keeps the caption');
    for (const t of ['Primary Key Index', 'Unique Index', 'Non-Unique Index', 'Trigger', 'Custom Property', 'Security Properties', 'Schema Object']) assert.ok((await page.locator('#cf-prev').textContent()).includes(t), t + ' is drawn in the preview');
    await page.selectOption('#cf [data-cc=sel]', 'sot'); await page.evaluate(() => { const i = document.querySelector('#cf [data-cc=col]'); i.value = '#aa0000'; i.dispatchEvent(new Event('input', { bubbles: true })); });
    assert.strictEqual(await page.locator('#cf-prev text.f-so').getAttribute('fill'), '#aa0000', 'the Schema Object Title colour reaches its sample');
    await page.click('#cf [data-ct=fonts]');
    const opts = await page.locator('#cf [data-cs] option').allTextContents(); assert.strictEqual(opts[opts.length - 1], 'All Diagram Objects', 'the list ends with All Diagram Objects');
    assert.strictEqual(await page.locator('#cf-prev.cf-all').count(), 0); await page.selectOption('#cf [data-cs]', 'all'); assert.strictEqual(await page.locator('#cf-prev.cf-all').count(), 1, 'the preview marks every text');
    await page.fill('#cf [data-cf=f]', 'Georgia'); await page.dispatchEvent('#cf [data-cf=f]', 'input');
    const fam = await page.evaluate(() => [...document.querySelectorAll('#cf-prev text')].filter(t => /\bf-/.test(t.getAttribute('class') || '')).map(t => t.getAttribute('class') + ':' + getComputedStyle(t).fontFamily.replace(/"/g, '')).filter(f => !f.endsWith(':Georgia')));
    assert.deepStrictEqual(fam, [], 'every role with a sample is redrawn with the font');
    await page.click('#cf-ok'); await until(page, () => !document.getElementById('cf').open);
    const f = await page.evaluate(() => M.fonts), keys = await page.evaluate(() => FONT_ROLES.map(r => r[0]));
    assert.deepStrictEqual(Object.keys(f).sort(), keys.slice().sort(), 'the model holds the font for every role, none under "all"'); assert.ok(Object.values(f).every(v => v.f === 'Georgia'));
    await close(app, page, errs);
  });

  test('title block fields are live from Diagram Properties (Author, Version)', async () => {
    const { app, page, errs } = await open();
    await setModel(page, MODEL());
    await page.evaluate(() => { DOB.addTitle(M, { x: 20, y: 300 }); commit(); draw(); });
    await cmd(page, 'diagramProps'); await until(page, () => document.getElementById('mp') && document.getElementById('mp').open);
    await page.fill('#mp [data-mp=au]', 'Ann'); await page.fill('#mp [data-mp=ve]', '2.5'); await page.click('#mp [data-act=ok], #mp-ok');
    await until(page, () => !document.getElementById('mp').open);
    await page.evaluate(() => { DOB.addTitle(M, { x: 300, y: 300 }); commit(); draw(); });
    const blocks = await page.locator('#cv g[data-dk=title]').allTextContents();
    assert.strictEqual(blocks.length, 2); for (const b of blocks) assert.ok(b.includes('Ann') && b.includes('2.5'), 'every title block, the one placed before and the one after, shows Ann and 2.5: ' + b);
    await close(app, page, errs);
  });

  test('the diagram menu has a Model submenu with its items', async () => {
    const { app, page, errs } = await open();
    await setModel(page, MODEL());
    await page.click('#cv', { button: 'right', position: { x: 40, y: 40 } }); await page.waitForSelector('.menu');
    await page.locator('.menu .mi .ml', { hasText: /^Model$/ }).click(); await page.waitForSelector('.menu[data-level="1"]');
    assert.deepStrictEqual(await page.locator('.menu[data-level="1"] .mi .ml').allTextContents(), ['Model Properties…', 'Model Options…', 'Validate Model…', 'Add New Physical Model…', 'Generate Physical Model…', 'Compare and Merge Utility…', 'Submodel Synch Utility…', 'Apply Naming Convention…', 'XML Schema Generation…']);
    await page.locator('.menu[data-level="1"] .mi .ml', { hasText: /^Model Properties…$/ }).click(); await until(page, () => document.getElementById('mp').open);
    await page.click('#mp-cancel'); await close(app, page, errs);
  });

  test('Export Image: the file name defaults to the model name, in the dialog and in the save dialog', async () => {
    const { app, page, errs } = await open();
    await setModel(page, { ...MODEL(), name: 'Shop' });
    await app.evaluate(({ dialog }) => { globalThis.__saveOpts = null; dialog.showSaveDialog = async (w, o) => { globalThis.__saveOpts = o; return { canceled: true }; }; });
    await cmd(page, 'exportImage'); await until(page, () => document.getElementById('ei').open);
    assert.strictEqual(await page.locator('#ei input[aria-label=File]').inputValue(), 'Shop.jpg', 'the model name, not diagram.jpg');
    await page.selectOption('#ei [data-ei=type]', 'png'); assert.strictEqual(await page.locator('#ei input[aria-label=File]').inputValue(), 'Shop.png');
    await page.click('#ei-ok'); await until(page, async () => true); await new Promise(r => setTimeout(r, 600));
    assert.match((await app.evaluate(() => globalThis.__saveOpts.defaultPath)).split(/[\\/]/).pop(), /^Shop\.png$/, 'the save dialog opens on the same name');
    await close(app, page, errs);
  });

  test('shape and line menus in order; Apply To Submodel(s) copies drawing objects; the Macros submenu', async () => {
    const { app, page, errs } = await open();
    await setModel(page, { ...MODEL(), diagrams: [{ id: 'd1', n: 'Sub One', objs: [{ id: 'p', x: 80, y: 60 }] }],
      draw: [{ id: 's1', k: 'shape', x: 100, y: 400, st: 'rect', n: 'ShapeOne' }, { id: 's2', k: 'shape', x: 400, y: 400, st: 'rect', n: 'ShapeTwo' }, { id: 'l1', k: 'line', a: 's1', b: 's2' }] });
    const at = (x, y) => page.evaluate(([x, y]) => { const r = document.getElementById('cv').getBoundingClientRect(); return { x: r.left + V.tx + x * V.s, y: r.top + V.ty + y * V.s }; }, [x, y]);
    const menu = async () => (await page.locator('.menu[data-level="0"] .mi .ml').allTextContents());
    let p = await at(110, 410); await page.mouse.click(p.x, p.y, { button: 'right' }); await page.waitForSelector('.menu');
    assert.deepStrictEqual(await menu(), ['Edit Shape…', 'Format…', 'Delete Shape', 'Apply To Submodel(s)…', 'Bring to Front', 'Send to Back', 'Bring Forward', 'Send Backward', 'Containment', 'Automation Scripts', 'Add/Remove Script Shortcuts', 'Cut', 'Copy']);
    assert.ok(await page.locator('.menu .mi:has-text("Format…")').evaluate(m => m.classList.contains('off')), 'Format is grey');
    await page.locator('.menu .mi .ml', { hasText: /^Automation Scripts$/ }).click(); await page.waitForSelector('.menu[data-level="1"]');
    assert.deepStrictEqual(await page.locator('.menu[data-level="1"] .mi .ml').allTextContents(), ['(No shortcuts selected)']); assert.ok(await page.locator('.menu[data-level="1"] .mi').evaluate(m => m.classList.contains('off')), 'grey');
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    // a shortcut chosen for shapes shows in place of the grey line
    await page.evaluate(() => { macUi.tg['Shape Right Mouse'] = ['n:' + MACRO_EXAMPLES[0].name]; });
    p = await at(110, 410); await page.mouse.click(p.x, p.y, { button: 'right' }); await page.locator('.menu .mi .ml', { hasText: /^Automation Scripts$/ }).click(); await page.waitForSelector('.menu[data-level="1"]');
    assert.deepStrictEqual(await page.locator('.menu[data-level="1"] .mi .ml').allTextContents(), [await page.evaluate(() => MACRO_EXAMPLES[0].name)]); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await page.evaluate(() => { macUi.tg['Shape Right Mouse'] = []; });
    // Apply To Submodel(s): the dialog of the entities; the shape is copied into the ticked submodel, once
    p = await at(110, 410); await page.mouse.click(p.x, p.y, { button: 'right' }); await page.locator('.menu .mi .ml', { hasText: /^Apply To Submodel\(s\)…$/ }).click(); await until(page, () => document.getElementById('as').open);
    assert.match(await page.locator('#as').textContent(), /Main Model/); await page.check('#as [data-as=d1]'); await page.click('#as-ok'); await until(page, () => !document.getElementById('as').open);
    assert.deepStrictEqual(await page.evaluate(() => M.draw.filter(o => o.dg === 'd1').map(o => o.n)), ['ShapeOne'], 'a copy of the shape is in Sub One');
    await page.evaluate(() => { sel = 's1'; multi.clear(); }); await cmd(page, 'applyToSubmodels'); await page.check('#as [data-as=d1]'); await page.click('#as-ok'); await until(page, () => !document.getElementById('as').open);
    assert.strictEqual(await page.evaluate(() => M.draw.filter(o => o.dg === 'd1').length), 1, 'applying again adds nothing');
    // the line menu: Apply To Submodel(s) follows Delete Line; it brings the line and both ends
    p = await page.evaluate(() => { const g = document.querySelector('#cv [data-dk=line] path, #cv [data-dk=line] polyline'); const b = g.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
    await page.mouse.click(p.x, p.y, { button: 'right' }); await page.waitForSelector('.menu');
    assert.deepStrictEqual(await menu(), ['Layout Line', 'Straighten Line', 'Format…', 'Delete Line', 'Apply To Submodel(s)…', 'Navigate to Parent', 'Navigate to Child']);
    await page.locator('.menu .mi .ml', { hasText: /^Apply To Submodel\(s\)…$/ }).click(); await until(page, () => document.getElementById('as').open); await page.check('#as [data-as=d1]'); await page.click('#as-ok'); await until(page, () => !document.getElementById('as').open);
    assert.deepStrictEqual(await page.evaluate(() => M.draw.filter(o => o.dg === 'd1').map(o => o.k).sort()), ['line', 'shape', 'shape'], 'the line came with its two ends');
    const ln = await page.evaluate(() => { const c = M.draw.filter(o => o.dg === 'd1'), l = c.find(o => o.k === 'line'); return c.some(o => o.id === l.a) && c.some(o => o.id === l.b); }); assert.ok(ln, 'the copy joins the copies');
    await close(app, page, errs);
  });

  test('the Line Editor offers None, Triangle, Ancient, Basic and Diamond; each is drawn at the line end', async () => {
    const { app, page, errs } = await open();
    await setModel(page, { ...MODEL(), draw: [{ id: 's1', k: 'shape', x: 100, y: 400, st: 'rect', n: 'ShapeOne' }, { id: 's2', k: 'shape', x: 400, y: 400, st: 'rect', n: 'ShapeTwo' }, { id: 'l1', k: 'line', a: 's1', b: 's2', ta: 'triangle' }] });
    await page.evaluate(() => DOBUI.edit('l1')); await until(page, () => document.getElementById('dln').open);
    for (const f of ['sa', 'ta']) assert.deepStrictEqual(await page.locator(`#dln select[data-f=${f}] option`).allTextContents(), ['None', 'Triangle', 'Ancient', 'Basic', 'Diamond']);
    await page.selectOption('#dln select[data-f=ta]', 'diamond'); await page.selectOption('#dln select[data-f=sa]', 'basic'); await page.click('#dln [data-act=ok]'); await until(page, () => !document.getElementById('dln').open);
    assert.strictEqual(await page.locator('#cv .ah-diamond').count(), 1); assert.strictEqual(await page.locator('#cv .ah-basic').count(), 1);
    assert.deepStrictEqual(await page.evaluate(() => { const l = M.draw.find(o => o.id === 'l1'); return [l.sa, l.ta]; }), ['basic', 'diamond']);
    await close(app, page, errs);
  });

  test('a subtype group has Comments (Alt+C): the dialog is titled Comments, the comment is kept', async () => {
    const { app, page, errs } = await open();
    await setModel(page, MODEL([{ id: 'k', n: 'Gamma', x: 80, y: 300, a: [] }]));
    await page.evaluate(() => { addSubtypes(M, 'p', ['k']); syncFks(M); commit(); draw(); });
    await page.locator('#cv g[data-sc] .hit').first().click({ button: 'right' }); await page.locator('.menu .mi .ml', { hasText: /^Comments…$/ }).click(); await until(page, () => document.getElementById('cm').open);
    assert.strictEqual(await page.locator('#cm-t').textContent(), 'Comments', 'no name after it');
    await page.fill('#cm-text', 'cl note'); await page.click('#cm-add'); await page.click('#cm-ok'); await until(page, () => !document.getElementById('cm').open);
    assert.deepStrictEqual(await page.evaluate(() => M.sc[0].cmt.map(c => c.t)), ['cl note']);
    await page.locator('#cv g[data-sc] .hit').first().click(); await page.keyboard.press('Alt+c'); await until(page, () => document.getElementById('cm').open);
    assert.match(await page.locator('#cm-list').textContent(), /cl note/, 'listed again when reopened'); await page.click('#cm-cancel');
    assert.strictEqual(await page.evaluate(() => validate(M)), null);
    await close(app, page, errs);
  });

  test('User Wizard in three pages: name and roles, grants per table, definition', async () => {
    const { app, page, errs } = await open();
    await setModel(page, { ...MODEL(), dbroles: [{ id: 'ro1', n: 'readers' }, { id: 'ro2', n: 'writers' }], views: [] });
    await page.evaluate(() => DOBUI.place('user', undefined, { x: 10, y: 10 })); await until(page, () => document.getElementById('dpw3').open);
    const title = () => page.locator('#dpw3 h3').textContent(), btn = a => page.locator(`#dpw3 [data-act=${a}]`);
    assert.strictEqual(await title(), 'User Wizard - Page 1 of 3');
    assert.deepStrictEqual(await page.locator('#dpw3 menu button').allTextContents(), ['Cancel', 'Help', 'Back', 'Next', 'Finish']);
    assert.ok(await btn('back').isDisabled() && await btn('next').isDisabled() && await btn('ok').isDisabled(), 'Back is grey on page 1; Next and Finish wait for a name');
    await page.fill('#dpw3 [data-f=n]', 'alice'); assert.ok(await btn('next').isEnabled() && await btn('ok').isEnabled());
    // Add: Select Roles to Apply to the User
    await page.click('#dpw3 [data-act=addrole]'); await until(page, () => document.getElementById('dsr3').open);
    assert.deepStrictEqual(await page.locator('#dsr3 menu button').allTextContents(), ['OK', 'Cancel', 'Help']); assert.match(await page.locator('#dsr3').textContent(), /Select All.*Unselect All/s);
    await page.click('#dsr3 [data-act=all]'); assert.strictEqual(await page.locator('#dsr3 [data-r]:checked').count(), 2); await page.click('#dsr3 [data-act=none]'); await page.check('#dsr3 [data-r=writers]'); await page.click('#dsr3 [data-act=ok]');
    assert.deepStrictEqual(await page.locator('#dpw3 [data-role]').allTextContents(), ['writers'], 'the role is in the Roles list'); await page.click('#dpw3 [data-role="0"]'); await page.click('#dpw3 [data-act=droprole]'); assert.strictEqual(await page.locator('#dpw3 [data-role]').count(), 0, 'Drop');
    await page.click('#dpw3 [data-act=addrole]'); await page.check('#dsr3 [data-r=readers]'); await page.click('#dsr3 [data-act=ok]');
    // page 2: grants
    await page.click('#dpw3 [data-act=next]'); assert.strictEqual(await title(), 'User Wizard - Page 2 of 3');
    assert.deepStrictEqual(await page.locator('#dpw3 .uz-grid th').allTextContents(), ['Table Name', 'INSE', 'SELE', 'UPD', 'DELE', 'REFE', 'ALTER']);
    assert.deepStrictEqual(await page.locator('#dpw3 .uz-grid td[data-uzrow]').allTextContents(), ['Alpha', 'Beta'], 'one row per entity');
    assert.deepStrictEqual(await page.locator('#dpw3 [data-uzt]').allTextContents(), ['Tables', 'Views']); assert.ok(await page.locator('#dpw3 label:has-text("Show inherited permissions") input').isDisabled());
    assert.match(await page.locator('#dpw3 .uz-legend').textContent(), /Granted.*with grant.*Revoked.*Revoked with cascade option.*Blue permissions are inherited via roles/s);
    assert.ok(await btn('grant').isDisabled(), 'Grant waits for a cell');
    await page.click('#dpw3 [data-uzc="p|SELECT"]'); await page.click('#dpw3 [data-act=grant]'); await page.click('#dpw3 [data-uzc="c|DELETE"]'); await page.click('#dpw3 [data-act=revoke]');
    assert.ok(await page.locator('#dpw3 [data-uzc="p|SELECT"]').textContent() === '✔' && await page.locator('#dpw3 [data-uzc="c|DELETE"]').textContent() === '✖');
    assert.strictEqual(await page.locator('#dpw3 .uz-grid td.off').count() > 0, true, 'ALTER is grey outside Oracle');
    // page 3 and Back
    await page.click('#dpw3 [data-act=next]'); assert.strictEqual(await title(), 'User Wizard - Page 3 of 3'); assert.ok(await btn('next').isDisabled(), 'Next ends on page 3');
    assert.match(await page.locator('#dpw3').textContent(), /Enter a definition here:/); await page.fill('#dpw3 [data-f=def]', 'an invented account');
    await page.click('#dpw3 [data-act=back]'); await page.click('#dpw3 [data-act=back]'); assert.strictEqual(await page.inputValue('#dpw3 [data-f=n]'), 'alice', 'Back keeps the name');
    await page.click('#dpw3 [data-act=ok]'); await until(page, () => !document.getElementById('dpw3').open);
    assert.deepStrictEqual(await page.evaluate(() => [M.dbusers.length, M.dbusers[0].n, M.dbusers[0].rl, M.dbusers[0].def, (M.draw || []).length, M.e.find(e => e.id === 'p').gr.map(g => [g.to, g.k, g.priv]), M.e.find(e => e.id === 'c').gr.map(g => [g.to, g.rv])]),
      [1, 'alice', ['readers'], 'an invented account', 0, [['alice', 'user', ['SELECT']]], [['alice', ['DELETE']]]], 'one user, nothing drawn, the grants reached the tables');
    assert.match(await page.evaluate(() => sql(M, 'postgres', { perms: true, users: [M.dbusers[0].id] })), /GRANT SELECT ON/, 'the grant is written');
    await close(app, page, errs);
  });

  test('the Role Wizard has three pages too', async () => {
    const { app, page, errs } = await open();
    await setModel(page, MODEL());
    await page.evaluate(() => DOBUI.place('role', undefined, { x: 10, y: 10 })); await until(page, () => document.getElementById('dpw3').open);
    assert.strictEqual(await page.locator('#dpw3 h3').textContent(), 'Role Wizard - Page 1 of 3'); await page.fill('#dpw3 [data-f=n]', 'auditors'); await page.click('#dpw3 [data-act=next]'); await page.click('#dpw3 [data-act=next]'); await page.fill('#dpw3 [data-f=def]', 'read only');
    await page.click('#dpw3 [data-act=ok]'); await until(page, () => !document.getElementById('dpw3').open);
    assert.deepStrictEqual(await page.evaluate(() => [M.dbroles[0].n, M.dbroles[0].def, validate(M)]), ['auditors', 'read only', null]); await close(app, page, errs);
  });
};
