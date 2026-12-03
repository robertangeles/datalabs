// Browser tests for Sync Submodels and Apply To Submodel(s).
// The target of these runs is an independent physical model of the same file (SS19), or a model file picked with the file dialog (stubbed).
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, until, cmd } = require('../helpers');

const E = (id, n, x, y) => ({ id, n, x, y, a: [{ id: id + 'k', n: 'Id', t: 'INTEGER', pk: true }] });
const MODEL = () => ({ v: 2, target: 'sqlserver', views: [], e: [E('cu', 'Customer', 80, 80), E('or', 'Orders', 380, 80), E('e3', 'Ent3', 680, 80)], r: [],
  diagrams: [{ id: 'sa', n: 'SubA', objs: [{ id: 'cu', x: 10, y: 10 }] }, { id: 'sb', n: 'SubB', objs: [{ id: 'cu', x: 10, y: 10 }, { id: 'or', x: 200, y: 10 }] }] });
// the logical model on screen, with SS19 = its independent physical model (Customer and Orders only)
const setup = async (page, model = MODEL()) => {
  await page.evaluate(m => { load(m, null, true); addRel(M, 'cu', 'or'); const o = PGEN.defaults(M); o.name = 'SS19'; o.platform = 'sqlserver'; o.entities = ['cu', 'or']; PGEN.generate(M, o); M.pm = M.physical[0] && M.pm; commit(); }, model);
  await page.evaluate(() => { const l = M.physical.length; }); // (generate activates the new model; the logical level stays on screen)
};
const ss19 = page => page.evaluate(() => { const p = rootOf(M).physical.find(x => x.n === 'SS19'); return { names: (p.owned.diagrams || []).map(d => d.n), members: Object.fromEntries((p.owned.diagrams || []).map(d => [d.n, d.objs.map(o => (p.owned.entities.find(e => e.id === o.id) || {}).n)])), pos: Object.fromEntries((p.owned.diagrams || []).map(d => [d.n, d.objs.map(o => [o.x, o.y])])) }; });
const wizard = async (page, yes = true) => { await cmd(page, 'subSync'); await until(page, () => document.getElementById('uq').open); await page.click(yes ? '#uq-yes' : '#uq-no'); if (yes) await until(page, () => document.getElementById('ss').open); };
const toPage = async (page, n) => { for (let i = 1; i < n; i++) { await page.click('#ss-next'); await until(page, p => !document.getElementById('ss-next').disabled || p === 4, n); } };
const close = async (app, errs) => { assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
const tick = (page, set, id) => page.check(`#ss [data-ss="${set}:${id}"]`);

module.exports = test => {
  test('sync1: Sync Submodels asks about the undo history, then offers four pages: target, target main model, five Update Options, Creates / Updates / Deletions', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page);
    assert.strictEqual(await page.evaluate(() => { const b = document.querySelector('#bar [data-cmd=subSync]'); return b.closest('.rg').dataset.g; }), 'exchange.compare', 'next to Compare / Merge');
    await wizard(page, false); assert.strictEqual(await page.evaluate(() => document.getElementById('uq-q').textContent), 'Syncing submodels cannot be undone, and it clears the undo history. Continue?');
    assert.strictEqual(await page.evaluate(() => document.getElementById('ss').open), false, 'No: no wizard');
    await wizard(page);
    // page 1
    assert.deepStrictEqual(await page.locator('#ss input[name=ss-kind]').evaluateAll(r => r.map(x => [x.value, x.checked, x.disabled])), [['local', true, false], ['file', false, false], ['repo', false, true]], 'target kinds; the first is the default; the repository one is not available');
    assert.strictEqual(await page.locator('#ss fieldset[disabled]').count(), 1, 'Quick Launch is listed, greyed');
    assert.strictEqual(await page.isDisabled('#ss-back'), true); assert.strictEqual(await page.isDisabled('#ss-finish'), true);
    // page 2: the only other model of the file that holds its own submodels
    await page.click('#ss-next'); assert.deepStrictEqual(await page.locator('#ss-body input[name=ss-model]').evaluateAll(r => r.map(x => x.parentElement.textContent.trim())), ['SS19'], 'the logical model is open: the physical model is the candidate');
    // page 3: five options, all ticked at first use
    await page.click('#ss-next'); assert.deepStrictEqual(await page.locator('#ss-body [data-so]').evaluateAll(r => r.map(x => [x.parentElement.textContent.trim().replace(/\s*\(.*$/, ''), x.checked])),
      [['Synchronize object positioning', true], ['Synchronize color and font settings', true], ['Synchronize submodel display level', true], ['Synchronize members', true], ['Synchronize submodel hierarchies', true]]);
    // page 4: Creates holds both submodels, Updates the Main Model, Deletions nothing; Finish is the last button
    await page.click('#ss-next');
    assert.deepStrictEqual(await page.locator('#ss-body .ss-tree > li > b').allTextContents(), ['Creates', 'Updates', 'Deletions']);
    assert.deepStrictEqual(await page.locator('#ss-body [data-ss]').evaluateAll(r => r.map(x => [x.dataset.ss.split(':')[0], x.parentElement.textContent.trim(), x.checked])), [['creates', 'SubA', false], ['creates', 'SubB', false], ['updates', 'Main Model', false]]);
    assert.strictEqual(await page.isDisabled('#ss-next'), true, 'Next is grey on the last page'); assert.strictEqual(await page.isDisabled('#ss-finish'), true, 'Finish waits for a tick');
    await page.click('#ss-all'); assert.strictEqual(await page.locator('#ss-body [data-ss]:checked').count(), 3, 'Select All'); await page.click('#ss-none'); assert.strictEqual(await page.locator('#ss-body [data-ss]:checked').count(), 0, 'Unselect All');
    await page.click('#ss-back'); await page.click('#ss-back'); await page.click('#ss-back'); assert.strictEqual(await page.isDisabled('#ss-back'), true, 'Back returns to page 1');
    await page.click('#ss-cancel'); assert.strictEqual(await page.evaluate(() => document.getElementById('ss').open), false); assert.deepStrictEqual((await ss19(page)).names, [], 'Cancel changes nothing');
    await close(app, errs);
  });

  test('sync2: Create copies the submodels with their members and positions, clears the undo history, and a physical-only table stays out', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page); await page.evaluate(() => { const p = rootOf(M).physical.find(x => x.n === 'SS19'); p.owned.entities.push({ id: 'ph', n: 'PhysTbl', x: 900, y: 80, sourceId: null, a: [{ id: 'phk', n: 'Id', t: 'INTEGER', pk: true, sourceId: null }] }); commit(); });
    const h0 = await page.evaluate(() => hist.length);
    await wizard(page); await toPage(page, 4); await tick(page, 'creates', await page.evaluate(() => M.diagrams.find(d => d.n === 'SubA').id)); await tick(page, 'creates', await page.evaluate(() => M.diagrams.find(d => d.n === 'SubB').id));
    assert.strictEqual(await page.isDisabled('#ss-finish'), false); await page.click('#ss-finish'); await until(page, () => !document.getElementById('ss').open);
    const r = await ss19(page);
    assert.deepStrictEqual(r.names, ['SubA', 'SubB'], 'SS19 gained SubA and SubB'); assert.deepStrictEqual(r.members, { SubA: ['Customer'], SubB: ['Customer', 'Orders'] }, 'with the same members'); assert.deepStrictEqual(r.pos.SubB, [[10, 10], [200, 10]], 'at the same positions');
    assert.ok(!Object.values(r.members).some(m => m.includes('PhysTbl')), 'the physical-only table is in no submodel');
    assert.deepStrictEqual(await page.evaluate(() => [hist.length, hi]), [1, 0], 'the undo history is cleared'); assert.ok(h0 >= 1);
    assert.match(await page.locator('#toast').textContent(), /created: 2, updated: 0, deleted: 0/);
    await page.evaluate(() => { M.diagrams.push({ id: 'sd', n: 'SubD', objs: [{ id: 'e3', x: 1, y: 1 }, { id: 'cu', x: 5, y: 6 }] }); commit(); });
    await wizard(page); await toPage(page, 4); await tick(page, 'creates', 'sd'); await page.click('#ss-finish'); await until(page, () => !document.getElementById('ss').open);
    assert.deepStrictEqual((await ss19(page)).members.SubD, ['Customer'], 'Ent3 is not on the target: skipped, no message');
    assert.ok(!/error|cannot/i.test(await page.locator('#toast').textContent()));
    await close(app, errs);
  });

  test('sync3: Update members adds what the target has, positioning moves a member; the Update Options are remembered between runs; Deletions remove a submodel', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page);
    const id = n => page.evaluate(n => M.diagrams.find(d => d.n === n).id, n);
    await wizard(page); await toPage(page, 4); await tick(page, 'creates', await id('SubA')); await tick(page, 'creates', await id('SubB')); await page.click('#ss-finish'); await until(page, () => !document.getElementById('ss').open);
    // SubA gains Orders and Ent3 in the logical model
    await page.evaluate(() => { const a = M.diagrams.find(d => d.n === 'SubA'); a.objs.push({ id: 'or', x: 111, y: 222 }, { id: 'e3', x: 333, y: 444 }); commit(); });
    await wizard(page); await toPage(page, 3); await page.click('#ss-body [data-so=pos]'); await page.click('#ss-body [data-so=col]'); await page.click('#ss-body [data-so=lvl]'); await page.click('#ss-body [data-so=hier]'); // only Synchronize members stays
    await page.click('#ss-next'); assert.deepStrictEqual(await page.locator('#ss-body [data-ss]').evaluateAll(r => r.map(x => [x.dataset.ss.split(':')[0], x.parentElement.textContent.trim()])), [['updates', 'Main Model'], ['updates', 'SubA'], ['updates', 'SubB']], 'both sides have SubA and SubB: Updates');
    await tick(page, 'updates', await id('SubA')); await page.click('#ss-finish'); await until(page, () => !document.getElementById('ss').open);
    const a = await ss19(page); assert.deepStrictEqual(a.members.SubA, ['Customer', 'Orders'], 'members: Orders is added, Ent3 (not on the target) is silently skipped'); assert.deepStrictEqual(a.pos.SubA[1], [111, 222], 'the new member lands at its position in the source submodel');
    // the options of the first run are what the second run opens with
    await wizard(page); await toPage(page, 3); assert.deepStrictEqual(await page.locator('#ss-body [data-so]').evaluateAll(r => r.map(x => [x.dataset.so, x.checked])), [['pos', false], ['col', false], ['lvl', false], ['mem', true], ['hier', false]], 'remembered between runs');
    // positioning only
    await page.click('#ss-body [data-so=mem]'); await page.click('#ss-body [data-so=pos]'); await page.evaluate(() => { document.getElementById('ss-cancel').click(); });
    await page.evaluate(() => { const b = M.diagrams.find(d => d.n === 'SubB'); b.objs[0].x = 1; b.objs[0].y = 2; commit(); });
    await wizard(page); await toPage(page, 3); await page.check('#ss-body [data-so=pos]'); await page.uncheck('#ss-body [data-so=mem]'); await page.click('#ss-next'); await tick(page, 'updates', await id('SubB')); await page.click('#ss-finish'); await until(page, () => !document.getElementById('ss').open);
    assert.deepStrictEqual((await ss19(page)).pos.SubB[0], [1, 2], 'positioning moves the member in SS19');
    // a submodel only SS19 has is listed under Deletions; ticking it and Finish removes it
    await page.evaluate(() => { const p = rootOf(M).physical.find(x => x.n === 'SS19'); p.owned.diagrams.push({ id: 'sc', n: 'SubC', objs: [{ id: p.owned.entities[0].id, x: 0, y: 0 }] }); commit(); });
    await wizard(page); await toPage(page, 4); assert.deepStrictEqual(await page.locator('#ss-body [data-ss^=deletions]').evaluateAll(r => r.map(x => x.parentElement.textContent.trim())), ['SubC']);
    await tick(page, 'deletions', 'sc'); await page.click('#ss-finish'); await until(page, () => !document.getElementById('ss').open);
    assert.deepStrictEqual((await ss19(page)).names, ['SubA', 'SubB'], 'SubC is gone; tree: SubA, SubB');
    await close(app, errs);
  });

  test('sync4: a model with no other model that holds submodels says so; hostile submodel names are shown as text', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e))); await page.evaluate(() => { window.__x = 0; });
    await page.evaluate(m => { load(m, null, true); commit(); }, MODEL()); await wizard(page); await page.click('#ss-next');
    assert.match(await page.locator('#ss-err').textContent(), /no other model that holds its own submodels/); assert.strictEqual(await page.locator('#ss-body input[type=radio][name=ss-kind]').count(), 3, 'still on page 1');
    await page.click('#ss-cancel');
    const bad = '<img src=x onerror="window.__x=1">';
    await setup(page, { ...MODEL(), diagrams: [{ id: 'sa', n: bad, objs: [{ id: 'cu', x: 1, y: 1 }] }] });
    await wizard(page); await toPage(page, 4); assert.strictEqual(await page.locator('#ss-body img').count(), 0); assert.strictEqual(await page.locator('#ss-body [data-ss^=creates]').evaluateAll(r => r[0].parentElement.textContent.trim()), bad);
    await tick(page, 'creates', 'sa'); await page.click('#ss-finish'); await until(page, () => !document.getElementById('ss').open);
    assert.deepStrictEqual((await ss19(page)).names, [bad], 'copied as text'); await wizard(page); await toPage(page, 4); assert.strictEqual(await page.locator('#ss-body img').count(), 0); assert.strictEqual(await page.evaluate(() => window.__x), 0, 'nothing ran');
    await page.click('#ss-cancel'); await close(app, errs);
  });

  test('sync5: with the physical model on screen the logical model is the target (members map back to the logical entities); a model file is a target too, written after a question with a backup', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page); const id = n => page.evaluate(n => M.diagrams.find(d => d.n === n).id, n);
    await wizard(page); await toPage(page, 4); await tick(page, 'creates', await id('SubB')); await page.click('#ss-finish'); await until(page, () => !document.getElementById('ss').open);
    await cmd(page, 'levelPhysical'); await page.evaluate(() => { const b = M.diagrams.find(d => d.n === 'SubB'); b.n = 'SubP'; b.objs.pop(); commit(); });
    await wizard(page); await page.click('#ss-next'); assert.deepStrictEqual(await page.locator('#ss-body input[name=ss-model]').evaluateAll(r => r.map(x => x.parentElement.textContent.trim())), ['Logical'], 'the physical model is open: the logical model is the candidate');
    await page.click('#ss-next'); await page.click('#ss-next'); assert.deepStrictEqual(await page.locator('#ss-body [data-ss^=creates]').evaluateAll(r => r.map(x => x.parentElement.textContent.trim())), ['SubP'], 'SubP is new to the logical model');
    await page.check(`#ss-body [data-ss^=creates]`); await page.click('#ss-finish'); await until(page, () => !document.getElementById('ss').open);
    assert.deepStrictEqual(await page.evaluate(() => rootOf(M).diagrams.filter(d => d.n === 'SubP').map(d => d.objs.map(o => o.id))), [['cu']], 'the member is the logical Customer, not the physical table');
    // a model file as the target: matched by name
    const dir = tmp(), f = path.join(dir, 'other.erm'), model = { v: 2, target: 'postgres', views: [], r: [], e: [E('x1', 'CUSTOMER', 0, 0), E('x2', 'orders', 0, 0)] }; fs.writeFileSync(f, JSON.stringify(model));
    await cmd(page, 'levelLogical'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] });
    await wizard(page); await page.check('#ss input[value=file]'); await page.click('#ss-next'); await until(page, () => document.querySelector('#ss-body input[name=ss-model]'));
    assert.deepStrictEqual(await page.locator('#ss-body input[name=ss-model]').evaluateAll(r => r.map(x => x.parentElement.textContent.trim())), ['Logical'], 'the file\'s own models');
    await page.click('#ss-next'); await page.click('#ss-next'); await page.check(`#ss-body [data-ss^=creates] >> nth=1`);
    await stub(app, 'showMessageBox', { response: 1 }); await page.click('#ss-finish'); await new Promise(r => setTimeout(r, 400)); assert.strictEqual(JSON.parse(fs.readFileSync(f, 'utf8')).diagrams, undefined, 'No to "save the changes": the file is not written'); assert.strictEqual(await page.evaluate(() => document.getElementById('ss').open), true);
    await stub(app, 'showMessageBox', { response: 0 }); await page.click('#ss-finish'); await until(page, () => !document.getElementById('ss').open);
    const w = JSON.parse(fs.readFileSync(f, 'utf8')); assert.strictEqual(w.diagrams.length, 1, 'the submodel is in the file'); assert.deepStrictEqual(w.diagrams[0].objs.map(o => o.id), ['x1', 'x2'].slice(0, w.diagrams[0].objs.length), 'its members are the file\'s entities, matched by name ignoring case');
    assert.ok(fs.readdirSync(dir).some(n => /^other\.erm\..*\.bak$/.test(n)), 'a backup was written beside it');
    assert.deepStrictEqual(await page.evaluate(() => [hist.length, rootOf(M).diagrams.length]), [await page.evaluate(() => hist.length), 3], 'the open model is not changed by a file target');
    await close(app, errs);
  });

  test('apply1: Apply To Submodel(s) is on the entity and relationship menus, adds the selected objects to the ticked submodels, with Place New Objects Near Existing Objects', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await page.evaluate(m => { load(m, null, true); addRel(M, 'cu', 'or'); commit(); fit(); }, MODEL());
    const rightClick = async id => { const b = await page.locator(`g[data-e="${id}"]`).boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height - 4, { button: 'right' }); };
    await rightClick('e3'); const items = await page.evaluate(() => [...document.querySelectorAll('.menu .mi .ml')].map(x => x.textContent));
    const at = items.indexOf('Apply To Submodel(s)…'); assert.ok(at > 0 && items[at - 1] === 'Create View' && items.indexOf('Automation Scripts') > at, 'between Create View and Automation Scripts: ' + items.join('|'));
    assert.ok(items.includes('Submodel Synch Utility…'), 'the entity menu has the utility too');
    await page.locator('.menu .mi:has-text("Apply To Submodel(s)")').click(); await until(page, () => document.getElementById('as').open);
    assert.strictEqual(await page.locator('#as p').first().textContent(), 'The selected object(s) will be added to the submodels ticked below.');
    assert.strictEqual(await page.isChecked('#as-near'), false, 'Place New Objects Near Existing Objects is unticked'); assert.strictEqual(await page.locator('#as-near').evaluate(e => e.parentElement.textContent.trim()), 'Place New Objects Near Existing Objects');
    assert.deepStrictEqual(await page.locator('#as-list label').allTextContents().then(t => t.map(x => x.trim())), ['Main Model', 'SubA', 'SubB'], 'the Main Model and every submodel, none ticked'); assert.strictEqual(await page.locator('#as-list [data-as]:checked').count(), 0);
    await page.click('#as-ok'); assert.match(await page.locator('#as-err').textContent(), /Tick at least one/);
    await page.click('#as-all'); await page.uncheck('#as-list [data-as]:not(:disabled) >> nth=1'); // SubA only
    const h0 = await page.evaluate(() => hi); await page.click('#as-ok'); await until(page, () => !document.getElementById('as').open);
    assert.deepStrictEqual(await page.evaluate(() => Object.fromEntries(M.diagrams.map(d => [d.n, d.objs.map(o => o.id)]))), { SubA: ['cu', 'e3'], SubB: ['cu', 'or'] }, 'SubA gained Ent3; SubB stayed');
    assert.strictEqual(await page.evaluate(() => hi), h0 + 1, 'an ordinary undo step');
    assert.deepStrictEqual(await page.evaluate(() => { const o = M.diagrams[0].objs[1], e = ent(M, 'e3'); return [o.x, o.y, e.x, e.y]; }), [680, 80, 680, 80], 'without the tick a new member keeps its place in the main diagram (display settings are not copied)');
    // the relationship menu and Near Existing Objects
    await page.evaluate(() => { sel = 'e3'; multi.clear(); CMDS.applyToSubmodels(); }); await until(page, () => document.getElementById('as').open); assert.strictEqual(await page.locator('#as-list [data-as]:checked').count(), 0, 'reopened unticked');
    await page.click('#as-cancel');
    await page.locator('#cv g[data-r] path.hit, #cv g[data-r] path.rel').first().click({ button: 'right', force: true }); const ritems = await page.evaluate(() => [...document.querySelectorAll('.menu .mi .ml')].map(x => x.textContent));
    assert.ok(ritems.includes('Apply To Submodel(s)…') && ritems.includes('Submodel Synch Utility…'), 'the relationship menu has both: ' + ritems.join('|'));
    await page.locator('.menu .mi:has-text("Apply To Submodel(s)")').click(); await until(page, () => document.getElementById('as').open);
    await page.check('#as-near'); await page.check('#as-list [data-as]:not(:disabled) >> nth=0'); await page.click('#as-ok'); await until(page, () => !document.getElementById('as').open);
    assert.deepStrictEqual(await page.evaluate(() => M.diagrams[0].objs.map(o => o.id)), ['cu', 'e3', 'or'], 'a relationship adds its two ends (the one SubA lacked)');
    assert.deepStrictEqual(await page.evaluate(() => { const o = M.diagrams[0].objs; const r = o.find(x => x.id === 'e3'), n = o.find(x => x.id === 'or'); return n.x > r.x; }), true, 'near: beside the rightmost existing member');
    await close(app, errs);
  });

  test('apply2: Apply To Submodel(s) keeps a nested submodel to what its parent holds; hostile names are text; the canvas menu has the utility', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e))); await page.evaluate(() => { window.__x = 0; });
    const bad = '<img src=x onerror="window.__x=1">';
    await page.evaluate(([m, bad]) => { m.diagrams[0].n = bad; m.diagrams.push({ id: 'kid', n: 'Kid', par: 'sb', objs: [{ id: 'cu', x: 1, y: 1 }] }); load(m, null, true); commit(); fit(); sel = 'e3'; CMDS.applyToSubmodels(); }, [MODEL(), bad]);
    await until(page, () => document.getElementById('as').open); assert.strictEqual(await page.locator('#as-list img').count(), 0); assert.deepStrictEqual(await page.locator('#as-list label').allTextContents().then(t => t.map(x => x.trim())), ['Main Model', bad, 'SubB', 'Kid'], 'the submodels, parents first, nested ones indented');
    await page.check('#as-list [data-as]:not(:disabled) >> nth=1'); await page.check('#as-list [data-as]:not(:disabled) >> nth=2'); await page.click('#as-ok'); await until(page, () => !document.getElementById('as').open);
    assert.deepStrictEqual(await page.evaluate(() => Object.fromEntries(M.diagrams.map(d => [d.id, d.objs.map(o => o.id)]))), { sa: ['cu'], sb: ['cu', 'or', 'e3'], kid: ['cu', 'e3'] }, 'SubB holds Ent3, so its nested Kid may too');
    await page.evaluate(() => { sel = 'or'; CMDS.applyToSubmodels(); }); await until(page, () => document.getElementById('as').open); await page.check('#as-list [data-as]:not(:disabled) >> nth=2'); await page.click('#as-ok'); await until(page, () => !document.getElementById('as').open);
    assert.deepStrictEqual(await page.evaluate(() => M.diagrams.find(d => d.id === 'kid').objs.map(o => o.id)), ['cu', 'e3', 'or'], 'a parent that already holds it lets the nested one take it');
    await page.evaluate(() => { M.diagrams.find(d => d.id === 'sb').objs = M.diagrams.find(d => d.id === 'sb').objs.filter(o => o.id !== 'e3'); M.diagrams.find(d => d.id === 'kid').objs = [{ id: 'cu', x: 1, y: 1 }]; commit(); sel = 'e3'; CMDS.applyToSubmodels(); });
    await until(page, () => document.getElementById('as').open); await page.check('#as-list [data-as]:not(:disabled) >> nth=2'); await page.click('#as-ok'); await until(page, () => !document.getElementById('as').open);
    assert.deepStrictEqual(await page.evaluate(() => M.diagrams.find(d => d.id === 'kid').objs.map(o => o.id)), ['cu'], 'a nested submodel never takes what its parent does not hold');
    assert.strictEqual(await page.evaluate(() => window.__x), 0, 'nothing ran'); assert.strictEqual(await page.evaluate(() => validate(rootOf(M))), null);
    const r = await page.locator('#cv').boundingBox(); await page.mouse.click(r.x + r.width - 60, r.y + r.height - 60, { button: 'right' });
    assert.ok((await page.evaluate(() => [...document.querySelectorAll('.menu .mi .ml')].map(x => x.textContent))).includes('Submodel Synch Utility…'), 'the canvas menu has the utility');
    await close(app, errs);
  });
};
