// Browser tests for the leftovers of the relationship wave: the armed relationship tool, elbowed lines by default, the Display Options dialog, Delete Entity,
// attribute delete, the alternate-key Parent Key, containment, line colour, hide/show, re-docking and verb phrase positions.
const assert = require('assert');
const { launch, stub, tmp, until, cmd, relTool } = require('../helpers');

const ENT = (id, n, x, y, extra = {}) => ({ id, n, x, y, a: [{ id: id + '1', n: n + ' Id', t: 'CHAR(10)', pk: true }], ...extra });
const MODEL = (rel, more = []) => ({ v: 2, target: 'postgres', views: [], e: [ENT('p', 'P', 80, 60), ENT('c', 'C', 440, 140), ...more], r: rel === null ? [] : [{ id: 'r1', p: 'p', c: 'c', ident: false, card: '1:N', opt: false, ...rel }] });
const setModel = (page, model, select) => page.evaluate(([m, s]) => { load(m, null, true); if (s) { sel = s; panel(); draw(); } }, [model, select || null]);
const box = (page, id) => page.locator(`#cv g[data-e="${id}"] .box`).boundingBox();
const click = async (page, id, opts) => { const b = await box(page, id); await page.mouse.click(b.x + b.width / 2, b.y + 8, opts); };
const lineAt = (page, f = 0.15) => page.evaluate(k => { const p = document.querySelector('#cv g[data-r] path.rel'), q = p.getPointAtLength(p.getTotalLength() * k), m = p.getScreenCTM(); return { x: q.x * m.a + m.e, y: q.y * m.d + m.f }; }, f);
const menuItem = async (page, at, ...labels) => { await page.mouse.click(at.x, at.y, { button: 'right' }); for (const l of labels) await page.locator('.menu .mi .ml', { hasText: new RegExp(`^${l.replace(/[()]/g, '\\$&')}$`) }).first().click(); };
const emptySpot = async page => { const r = await page.locator('#cv').boundingBox(); return { x: r.x + r.width - 60, y: r.y + r.height - 60 }; };
const names = (page, id) => page.evaluate(i => M.e.find(e => e.id === i).a.map(a => a.n), id);
const openDsp = async (page, tab) => { await cmd(page, 'displayOpts'); if (await page.locator('#uq').evaluate(d => d.open)) await page.click('#uq-yes'); await until(page, () => document.getElementById('dsp').open); if (tab) await page.click(`#dsp [data-dt=${tab}]`); };

module.exports = test => {
  test('rel8: the relationship tool stays armed after drawing; right-click on the empty diagram or Select ends it', async () => {
    const { app, page } = await launch(tmp());
    await setModel(page, MODEL(null, [ENT('d', 'D', 80, 300)]));
    await relTool(page, 'nonid'); await click(page, 'p'); await click(page, 'c'); await until(page, () => M.r.length === 1);
    assert.strictEqual(await page.evaluate(() => mode), 'rel', 'still armed after the first relationship');
    await click(page, 'p'); await click(page, 'd'); await until(page, () => M.r.length === 2); assert.strictEqual(await page.evaluate(() => mode), 'rel', 'and after the second');
    const spot = await emptySpot(page); await page.mouse.click(spot.x, spot.y, { button: 'right' });
    await until(page, () => mode === null); assert.strictEqual(await page.locator('.menu').count(), 0, 'the right-click ends the tool instead of opening the diagram menu');
    await relTool(page, 'nonid'); await cmd(page, 'selectTool'); assert.strictEqual(await page.evaluate(() => mode), null, 'Select ends it too');
    await relTool(page, 'nonid'); await click(page, 'c'); await page.keyboard.press('Escape'); assert.deepStrictEqual(await page.evaluate(() => [mode, pend]), [null, null], 'Esc as well');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('rel9: a new model draws elbowed lines; a model saved without a style stays straight; Relationship Style is a model option', async () => {
    const { app, page } = await launch(tmp());
    assert.strictEqual(await page.evaluate(() => M.lines), 'orthogonal', 'new models: Elbowed');
    await setModel(page, MODEL({}), 'r1'); const old = MODEL({}); delete old.lines; await setModel(page, old, 'r1');
    assert.ok(!/H/.test(await page.locator('#cv g[data-r] path.rel').first().getAttribute('d')) || /L/.test(await page.locator('#cv g[data-r] path.rel').first().getAttribute('d')), 'an old model keeps its straight lines');
    await openDsp(page, 'rel'); assert.strictEqual(await page.locator('#dsp input[data-o=lines]:checked').getAttribute('value'), 'straight', 'the saved style is shown');
    await page.check('#dsp input[data-o=lines][value=orthogonal]'); await page.click('#dsp-ok'); await until(page, () => M.lines === 'orthogonal');
    assert.ok(/H/.test(await page.locator('#cv g[data-r] path.rel').first().getAttribute('d')), 'redrawn right-angled');
    const files = await page.evaluate(() => Object.fromEntries(REPO.toFiles(M))); assert.strictEqual(JSON.parse(files['model.json']).lines, 'orthogonal', 'saved with the model');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('rel10: Display Options: the question, the five tabs with their defaults, grid, relationship options, Apply To', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setModel(page, { ...MODEL({ bn: 'Places', cname: 'RefP1', trg: { p: { d: 'C' } }, vp: 'places' }), lines: 'orthogonal' }, 'r1');
    await page.evaluate(() => { M.diagrams = [{ id: 'sm1', n: 'Sub1', objs: [{ id: 'p', x: 80, y: 60 }, { id: 'c', x: 440, y: 140 }] }]; commit(); });
    await cmd(page, 'displayOpts'); await until(page, () => document.getElementById('uq').open);
    assert.strictEqual(await page.locator('#uq-q').textContent(), 'Changing display options cannot be undone, and it clears the undo history. Continue?');
    assert.strictEqual(await page.locator('#uq-skip').isChecked(), false); assert.strictEqual((await page.locator('#uq-skip').evaluate(e => e.parentElement.textContent)).trim(), 'Do not display this dialog again.');
    await page.click('#uq-no'); assert.strictEqual(await page.evaluate(() => document.getElementById('dsp').open), false, 'No: nothing opens');
    await cmd(page, 'displayOpts'); await until(page, () => document.getElementById('uq').open); await page.check('#uq-skip'); await page.click('#uq-yes'); await until(page, () => document.getElementById('dsp').open);
    assert.deepStrictEqual(await page.locator('#dsp-tabs button').allTextContents(), ['Diagram', 'Entity', 'Relationship', 'View', 'Drawing Shapes', 'Security Objects', 'Apply To']);
    await page.click('#dsp [data-dt=diagram]'); const st = () => page.locator('#dsp-body').evaluate(b => [...b.querySelectorAll('input,select')].map(i => i.type === 'checkbox' ? [i.checked, i.disabled] : i.value));
    assert.deepStrictEqual(await st(), [[false, true], [false, true], [false, false], '0.25', '3', 'in'], 'Page Boundaries and Auto-center are greyed; snap to grid off; step 0.25, 3 steps, Inches');
    await page.click('#dsp [data-dt=rel]');
    assert.deepStrictEqual(await page.locator('#dsp-body input').evaluateAll(l => l.map(i => [i.parentElement.textContent.trim(), i.checked])), [['Elbowed', true], ['Straight', false], ['IDEF1X', false], ['IE (Martin/Finkelstein)', false], ['IE (Crows Foot)', true], ['IE (Hide Foreign Keys)', false],
      ['Cardinality', true], ['Verb Phrases', true], ['Relationship Business Name', false], ['Relationship Constraint Name', false], ['Trigger Action', false], ['Containment', true], ['Full Rolename', false]], 'the defaults');
    await page.click('#dsp [data-dt=view]'); assert.deepStrictEqual(await page.locator('#dsp-body input[type=checkbox]').evaluateAll(l => l.map(i => [i.parentElement.textContent.trim(), i.checked, i.disabled])).then(r => r.slice(0, 2)), [['Display Views', true, false], ['Display View Relationships', true, true]]);
    await page.click('#dsp [data-dt=apply]'); assert.deepStrictEqual(await page.locator('#dsp-body label').evaluateAll(l => l.map(i => [i.textContent.trim(), i.querySelector('input').checked])), [['Main Model', true], ['Sub1', false]]);
    await page.click('#dsp [data-dall="0"]'); assert.strictEqual(await page.locator('#dsp-body input:checked').count(), 0); await page.click('#dsp [data-dall="1"]'); assert.strictEqual(await page.locator('#dsp-body input:checked').count(), 2);
    // relationship texts and the grid, applied to the main model only
    await page.click('#dsp [data-dall="0"]'); await page.check('#dsp-body input[data-dto=""]');
    await page.click('#dsp [data-dt=rel]'); for (const k of ['rbn', 'rcn', 'rtrg']) await page.check(`#dsp input[data-o=${k}]`);
    await page.click('#dsp [data-dt=diagram]'); await page.check('#dsp input[data-o=grid]'); await page.fill('#dsp input[data-o=gstep]', '0.5');
    await page.click('#dsp-ok'); await until(page, () => !document.getElementById('dsp').open);
    const text = await page.locator('#cv #verbs').textContent(); assert.ok(/Places/.test(text) && /RefP1/.test(text) && /D:C/.test(text) && /places/.test(text), 'business name, constraint name, trigger action and verb phrase on the line: ' + text);
    assert.strictEqual(await page.locator('#cv pattern#grid').count(), 1, 'the grid is drawn'); assert.deepStrictEqual(await page.evaluate(() => [DISP.grid, DISP.gstep, (M.diagrams[0].disp || null)]), [true, 0.5, null], 'the sub model was not ticked');
    assert.strictEqual(await page.evaluate(() => hist.length), 1, 'the undo history was cleared');
    // snap: a dragged entity lands on the grid (0.5 in = 48 px)
    const b = await box(page, 'c'); await page.mouse.move(b.x + 30, b.y + 10); await page.mouse.down(); await page.mouse.move(b.x + 77, b.y + 53, { steps: 4 }); await page.mouse.up();
    assert.deepStrictEqual(await page.evaluate(() => [M.e[1].x % 48, M.e[1].y % 48]), [0, 0], 'snapped to the grid step');
    // Apply To a sub model: it gets its own copy, stored with the model and round-tripped
    await openDsp(page, 'apply'); assert.strictEqual(await page.locator('#uq').evaluate(d => d.open), false, 'the question is not asked again'); await page.check('#dsp-body input[data-dto=sm1]'); await page.click('#dsp [data-dt=rel]'); await page.uncheck('#dsp input[data-o=verbs]'); await page.click('#dsp-ok');
    assert.deepStrictEqual(await page.evaluate(() => [M.diagrams[0].disp.verbs, M.diagrams[0].disp.grid, DISP.verbs]), [false, true, false], 'the sub model has its copy');
    assert.strictEqual(await page.evaluate(() => REPO.fromFiles(REPO.toFiles(M)).model.diagrams[0].disp.gstep), 0.5);
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('rel11: Delete Entity asks with Make All Child FK\'s Native (button, Delete key, right-click); attribute delete asks; a foreign key cannot be deleted', async () => {
    const { app, page } = await launch(tmp());
    const mk = () => setModel(page, MODEL({}));
    await mk(); await page.evaluate(() => { sel = 'p'; panel(); draw(); }); await page.keyboard.press('Delete'); await until(page, () => document.getElementById('reldel').open);
    assert.strictEqual(await page.locator('#reldel-q').textContent(), 'Are you sure you want to delete the entity P?'); assert.strictEqual((await page.locator('#reldel-native').evaluate(e => e.parentElement.textContent)).trim(), "Make All Child FK's Native"); assert.strictEqual(await page.locator('#reldel-native').isChecked(), false);
    await page.click('#reldel-no'); assert.strictEqual(await page.evaluate(() => M.e.length), 2, 'No keeps it');
    await page.keyboard.press('Delete'); await until(page, () => document.getElementById('reldel').open); await page.click('#reldel-yes'); await until(page, () => M.e.length === 1); assert.deepStrictEqual(await names(page, 'c'), ['C Id'], 'unticked: the child loses its foreign key');
    await mk(); await click(page, 'p', { button: 'right' }); await page.locator('.menu .mi .ml', { hasText: /^Delete Entity$/ }).click(); await until(page, () => document.getElementById('reldel').open);
    await page.check('#reldel-native'); await page.click('#reldel-yes'); await until(page, () => M.e.length === 1);
    assert.deepStrictEqual(await page.evaluate(() => M.e[0].a.map(a => [a.n, !!a.fk, !!a.pk])), [['C Id', false, true], ['P Id', false, false]], 'ticked: the child keeps P Id as a native column'); assert.strictEqual(await page.evaluate(() => M.r.length), 0);
    // the Entity Editor: the foreign key row cannot be deleted; another attribute asks first
    await mk(); await page.evaluate(() => { M.e[1].a.push({ id: 'c2', n: 'Notes', t: 'CHAR(10)', pk: false }); sel = 'c'; panel(); draw(); }); await page.click('#pn #ee-open'); await until(page, () => document.getElementById('ee').open); await page.click('#ee [data-et=attrs]');
    assert.deepStrictEqual(await page.locator('#ee [data-arem]').evaluateAll(l => l.map(b => b.disabled)), [false, true, false], 'Delete is greyed for the foreign key (P Id)');
    assert.deepStrictEqual(await page.locator('#ee [data-aup]').evaluateAll(l => l.map(b => b.disabled)).then(x => x[1]), true);
    await page.locator('#ee [data-arem="2"]').click(); await until(page, () => document.getElementById('reldel').open); assert.strictEqual(await page.locator('#reldel-q').textContent(), 'Delete this attribute?'); assert.strictEqual(await page.locator('#reldel-native').isVisible(), false, 'a plain Yes / No question');
    await page.click('#reldel-no'); assert.strictEqual(await page.locator('#ee tr.attr').count(), 3); await page.locator('#ee [data-arem="2"]').click(); await until(page, () => document.getElementById('reldel').open); await page.click('#reldel-yes');
    await until(page, () => document.querySelectorAll('#ee tr.attr').length === 2); await page.click('#ee-ok'); assert.deepStrictEqual(await names(page, 'c'), ['C Id', 'P Id']);
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('rel12: the Parent Key combo lists the alternate keys; choosing one moves the foreign key onto its columns; deleting the key falls back', async () => {
    const { app, page } = await launch(tmp());
    const M0 = MODEL({ ident: true }); M0.e[0].a.push({ id: 'p2', n: 'Par Alt', t: 'CHAR(10)', pk: false }); M0.e[0].ak = [{ id: 'k1', n: 'AKPar', cols: ['p2'] }];
    await setModel(page, M0, 'r1'); const at = await lineAt(page, 0.5); await page.mouse.dblclick(at.x, at.y); await until(page, () => document.getElementById('re').open);
    assert.deepStrictEqual(await page.locator('#re select[data-rp=pkey] option').allTextContents(), ['AKPar', 'Primary Key'], 'alternate keys by name, then Primary Key'); assert.strictEqual(await page.locator('#re select[data-rp=pkey]').isDisabled(), false);
    assert.strictEqual(await page.locator('#re select[data-rp=pkey]').inputValue(), '', 'Primary Key is chosen');
    await page.selectOption('#re select[data-rp=pkey]', 'k1'); assert.strictEqual(await page.locator('#re-head .v').nth(2).textContent(), 'Par Alt', 'Parent Key(s) follows the choice');
    await page.click('#re-ok'); await until(page, () => !document.getElementById('re').open); assert.deepStrictEqual(await names(page, 'c'), ['C Id', 'Par Alt'], 'the foreign key is renamed to the alternate key\'s column');
    assert.deepStrictEqual(await page.evaluate(() => { const a = M.e[1].a.find(x => x.n === 'Par Alt'); return [a.pk, M.r[0].pkey, !!a.fk]; }), [true, 'k1', true], 'identifying: part of the child key');
    await page.evaluate(() => { M.e[0].ak = []; syncFks(M); commit(); }); assert.deepStrictEqual(await names(page, 'c'), ['C Id', 'P Id'], 'the key is gone: the primary key again, silently'); assert.strictEqual(await page.evaluate(() => M.r[0].pkey), undefined);
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('rel13: Containment group, colour, hide / show, re-docking and verb phrase positions', async () => {
    const { app, page } = await launch(tmp(), { panel: false });
    await setModel(page, MODEL({ vp: 'places' }), 'r1'); let at = await lineAt(page, 0.5); await page.mouse.dblclick(at.x, at.y); await until(page, () => document.getElementById('re').open);
    assert.strictEqual(await page.locator('#re input[data-rp="cnt.pc"]').isDisabled(), true, 'Parent is Container waits for Containing'); await page.check('#re input[data-rp="cnt.c"]'); assert.strictEqual(await page.locator('#re input[data-rp="cnt.pc"]').isDisabled(), false); await page.check('#re input[data-rp="cnt.pc"]');
    await page.click('#re-ok'); await until(page, () => !document.getElementById('re').open); assert.deepStrictEqual(await page.evaluate(() => M.r[0].cnt), { c: true, pc: true });
    await page.evaluate(() => { M.r[0].cnt = { c: true, pc: true }; }); at = await lineAt(page, 0.5); await page.mouse.dblclick(at.x, at.y); await until(page, () => document.getElementById('re').open); await page.uncheck('#re input[data-rp="cnt.c"]'); await page.click('#re-ok'); await until(page, () => !document.getElementById('re').open);
    assert.strictEqual(await page.evaluate(() => M.r[0].cnt), undefined, 'unticking Containing clears both');
    // colour
    at = await lineAt(page, 0.15); await menuItem(page, at, 'Relationship Color', 'Edit Settings…'); await until(page, () => document.getElementById('rcol').open);
    assert.strictEqual(await page.locator('#rcol h3').textContent(), 'Relationship Color'); await page.locator('#rcol-in').evaluate(i => { i.value = '#cc3300'; }); await page.click('#rcol-ok'); await until(page, () => M.r[0].col === '#cc3300');
    assert.ok(/#cc3300/.test(await page.locator('#cv g[data-r] path.rel').first().getAttribute('style')));
    await menuItem(page, at, 'Relationship Color', 'Set Relationship(s) to Use Submodel Defaults'); await until(page, () => M.r[0].col === undefined);
    // verb phrase: drag it, then Set Verb Position To Default
    const vb = await page.locator('#cv g[data-vr] text').boundingBox(); await page.mouse.move(vb.x + vb.width / 2, vb.y + vb.height / 2); await page.mouse.down(); await page.mouse.move(vb.x + vb.width / 2 + 30, vb.y + vb.height / 2 + 40, { steps: 4 }); await page.mouse.up();
    await until(page, () => M.r[0].vpos && M.r[0].vpos.vp); const vp = await page.evaluate(() => [M.r[0].vpos.vp, V.s]); assert.ok(Math.abs(vp[0].dx - 30 / vp[1]) <= 3 && Math.abs(vp[0].dy - 40 / vp[1]) <= 3, 'moved by the drag: ' + JSON.stringify(vp));
    await menuItem(page, await lineAt(page, 0.15), 'Set Verb Position To Default'); await until(page, () => !M.r[0].vpos);
    // re-docking: drag the middle of the elbowed line below both boxes
    await page.evaluate(() => { M.lines = 'orthogonal'; commit(); }); const mid = await lineAt(page, 0.5), eb = await box(page, 'c');
    await page.mouse.move(mid.x, mid.y); await page.mouse.down(); await page.mouse.move(mid.x, eb.y + eb.height + 90, { steps: 6 }); await page.mouse.up();
    await until(page, () => M.r[0].dk && M.r[0].dk.s === 'b'); assert.ok(/^M[\d.]+ [\d.]+V[\d.]+H[\d.]+V[\d.]+$/.test(await page.locator('#cv g[data-r] path.rel').first().getAttribute('d')), 'under both boxes');
    await menuItem(page, await lineAt(page, 0.5), 'Reset To Default Docking Position'); await until(page, () => !M.r[0].dk);
    // hide / show: Hide Relationship(s) exists only in a submodel, so the main diagram's menu has no such item (the test used to hide in the main diagram)
    await page.mouse.click((await lineAt(page, 0.15)).x, (await lineAt(page, 0.15)).y, { button: 'right' }); assert.strictEqual(await page.locator('.menu .mi .ml', { hasText: /^Hide Relationship/ }).count(), 0, 'no Hide Relationship in the main diagram'); await page.keyboard.press('Escape');
    await page.evaluate(() => { const d = createSubmodel(M, 'S1', M.e.map(e => e.id)); commit(); showDiagram(d.id); draw(); });
    await menuItem(page, await lineAt(page, 0.15), 'Hide Relationship(s)'); await until(page, () => document.getElementById('hr').open); await page.click('#hr-yes'); await until(page, () => M.r[0].hid && M.r[0].hid[0] === M.diagrams[0].id); assert.strictEqual(await page.locator('#cv g[data-r]').count(), 0);
    await cmd(page, 'showHidden'); await until(page, () => !M.r[0].hid); assert.strictEqual(await page.locator('#cv g[data-r]').count(), 1);
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
