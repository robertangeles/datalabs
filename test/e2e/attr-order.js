// Browser tests: the per-model Attribute Order (Logical Order / Physical Order), the selected-row rule in a Logical Order grid, a derived physical model following the logical sequence.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, until, cmd, cancelEe } = require('../helpers');
const REFUSED = 'Attributes cannot be moved by dragging while the display order differs from the attribute order. Change the display level or the attribute order type, then try again.';
const spy = app => app.evaluate(({ dialog }) => { globalThis.__box = []; dialog.showMessageBox = async (w, o) => { globalThis.__box.push([o.message, o.type, o.buttons.join()]); return { response: 0 }; }; });
const boxes = app => app.evaluate(() => globalThis.__box);
const quit = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
const at = (id, n, pk) => ({ id, n, t: 'CHAR(10)', pk: !!pk, ...(pk ? { nn: true } : {}) });
const model = (order, seq = ['kB', 'kA', 'nD', 'nA', 'nC']) => ({ v: 2, target: 'postgres', views: [], r: [], ...(order === 'p' ? { opt: { attrOrder: 'p' } } : {}), e: [
  { id: 'cust', n: 'Cust', x: 30, y: 40, a: seq.map(n => at('c_' + n, n, n[0] === 'k')) },
  { id: 'ord', n: 'Ord', x: 330, y: 40, a: [at('o_oK', 'oK', 1), at('o_nB', 'nB'), at('o_nC', 'nC')] }] });
const open = (page, m) => page.evaluate(x => { load(x, null, true); fit(); }, m);
const seq = (page, id = 'cust') => page.evaluate(i => M.e.find(e => e.id === i).a.map(a => a.n).join(), id);
const grid = async (page, name = 'Cust') => { await page.evaluate(n => openEe(M.e.find(e => e.n === n).id), name); await until(page, () => document.getElementById('ee').open); await page.click('#ee [data-et=attrs]'); };
const rows = page => page.locator('#ee tr.attr').evaluateAll(l => l.map(r => { const i = r.querySelector('[data-k=n],[data-k=pn]'); return i.value || i.placeholder; }));
const state = page => page.locator('#ee tr.attr').evaluateAll(l => l.map(r => (r.querySelector('[data-aup]').disabled ? '-' : 'U') + (r.querySelector('[data-adn]').disabled ? '-' : 'D')).join(' '));
const physView = async page => { await page.evaluate(() => { const v = document.getElementById('viewmode'); v.value = 'physical'; v.dispatchEvent(new Event('change')); fit(); }); await until(page, () => VIEW === 'physical'); };
const optsOpen = async page => { await cmd(page, 'modelOptions'); await until(page, () => document.getElementById('dd').open); };

module.exports = test => {
  test('attrorder1: Model Options > General Options has the Attribute Order group on the logical model only (Logical Order by default), OK applies it with no question, the file is dirty', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e))); await open(page, model());
    await optsOpen(page); const g = page.locator('#dd-body fieldset', { has: page.locator('legend', { hasText: 'Attribute Order' }) });
    assert.strictEqual(await g.count(), 1, 'the group'); assert.deepStrictEqual(await g.locator('label').allTextContents().then(l => l.map(t => t.trim())), ['Logical Order', 'Physical Order']);
    assert.ok(await g.locator('[data-mo="ao:l"]').isChecked(), 'Logical Order is the default'); assert.ok(!(await g.locator('[data-mo="ao:p"]').isChecked()));
    await spy(app); await g.locator('[data-mo="ao:p"]').check(); await page.click('#dd-ok'); await until(page, () => !document.getElementById('dd').open);
    assert.strictEqual(await page.evaluate(() => M.opt.attrOrder), 'p'); assert.deepStrictEqual(await boxes(app), [], 'no prompt, warning or dialog'); assert.ok((await page.evaluate(() => document.title)).includes('*'), 'the document is dirty');
    await optsOpen(page); assert.ok(await page.locator('#dd-body [data-mo="ao:p"]').isChecked(), 'reopening shows the new value'); await page.click('#dd-ok'); await until(page, () => !document.getElementById('dd').open);
    assert.deepStrictEqual(await boxes(app), []);
    // the physical model's Model Options has no such group
    await physView(page); await optsOpen(page); assert.strictEqual(await page.locator('#dd-body legend', { hasText: 'Attribute Order' }).count(), 0, 'no Attribute Order in the physical model'); assert.ok(await page.locator('#dd-body legend', { hasText: 'Naming Rules' }).count() > 0);
    await page.click('#dd-ok'); await until(page, () => !document.getElementById('dd').open); assert.strictEqual(await page.evaluate(() => M.opt.attrOrder), 'p', 'OK in the physical view keeps the logical setting');
    assert.deepStrictEqual(errs, []); await quit(app);
  });

  test('attrorder2: switching Physical to Logical regroups at once (keys first, the rest keep their order), Logical to Physical changes nothing, no dialog, the Display Level stays', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await open(page, model('p', ['kB', 'nD', 'kA', 'nA', 'kD', 'nC'])); await page.evaluate(() => { DISP.detail = 'physical'; draw(); }); await spy(app);
    await optsOpen(page); await page.check('#dd-body [data-mo="ao:l"]'); await page.click('#dd-ok'); await until(page, () => !document.getElementById('dd').open);
    assert.strictEqual(await seq(page), 'kB,kA,kD,nD,nA,nC', 'regrouped'); assert.strictEqual(await page.evaluate(() => M.opt && M.opt.attrOrder), undefined, 'Logical Order'); assert.strictEqual(await page.evaluate(() => DISP.detail), 'physical', 'Display Level unchanged');
    await optsOpen(page); await page.check('#dd-body [data-mo="ao:p"]'); await page.click('#dd-ok'); await until(page, () => !document.getElementById('dd').open);
    assert.strictEqual(await seq(page), 'kB,kA,kD,nD,nA,nC', 'Logical to Physical changes nothing'); assert.strictEqual(await page.evaluate(() => M.opt.attrOrder), 'p'); assert.strictEqual(await page.evaluate(() => DISP.detail), 'physical'); assert.deepStrictEqual(await boxes(app), []);
    assert.deepStrictEqual(errs, []); await quit(app);
  });

  test('attrorder3: Logical Order grid: keys first, Up and Down only inside the key group or the others, a PK added later goes after the last key', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e))); await open(page, model());
    await grid(page); assert.deepStrictEqual(await rows(page), ['kB', 'kA', 'nD', 'nA', 'nC']);
    assert.strictEqual(await state(page), '-D U- -D UD U-', 'Up off on row 1 and on the first non-key; Down off on the last key and the last row');
    await page.click('#ee [data-adn="0"]'); assert.deepStrictEqual(await rows(page), ['kA', 'kB', 'nD', 'nA', 'nC'], 'a key moves inside the keys'); await page.click('#ee [data-aup="4"]'); assert.deepStrictEqual(await rows(page), ['kA', 'kB', 'nD', 'nC', 'nA'], 'a non-key moves inside the others');
    await page.locator('#ee tr.attr').nth(3).locator('[data-k=pk]').click(); assert.deepStrictEqual(await rows(page), ['kA', 'kB', 'nC', 'nD', 'nA'], 'a new key goes after the last key, above the non-keys');
    await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open); assert.strictEqual(await seq(page), 'kA,kB,nC,nD,nA'); assert.deepStrictEqual(await page.evaluate(() => M.e[0].a.filter(a => a.pk).map(a => a.n)), ['kA', 'kB', 'nC']);
    assert.deepStrictEqual(errs, []); await quit(app);
  });

  test('attrorder4: Physical Order grid: one free sequence, Up and Down cross the keys, Add inserts after the selected row', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e))); await open(page, model('p'));
    await grid(page); assert.strictEqual(await state(page), '-D UD UD UD U-', 'every row but the ends moves both ways');
    await page.click('#ee [data-aup="2"]'); await page.click('#ee [data-aup="1"]'); assert.deepStrictEqual(await rows(page), ['nD', 'kB', 'kA', 'nA', 'nC'], 'a non-key moved above the keys');
    await page.click('#ee [data-adn="0"]'); assert.deepStrictEqual(await rows(page), ['kB', 'nD', 'kA', 'nA', 'nC'], 'a non-key can sit between keys');
    await page.locator('#ee tr.attr').nth(1).locator('[data-k=n]').focus(); await page.click('#ee [data-nattr]'); await page.keyboard.type('nNew'); assert.deepStrictEqual(await rows(page), ['kB', 'nD', 'nNew', 'kA', 'nA', 'nC'], 'Add: right after the selected row');
    await page.locator('#ee tr.attr').nth(0).locator('[data-k=n]').focus(); await page.click('#ee [data-nattr]'); await page.keyboard.type('kNew'); await page.locator('#ee tr.attr').nth(1).locator('[data-k=pk]').click(); assert.deepStrictEqual(await rows(page), ['kB', 'kNew', 'nD', 'nNew', 'kA', 'nA', 'nC'], 'Add after a key row; ticking PK moves nothing');
    await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open); assert.strictEqual(await seq(page), 'kB,kNew,nD,nNew,kA,nA,nC');
    assert.deepStrictEqual(errs, []); await quit(app);
  });

  test('attrorder5: Physical Order + Physical Attribute Ordering draws one compartment in sequence with (PK); Logical Attribute Order over the same sequence draws grouped; the level does not follow the setting', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e))); await open(page, model('p', ['kB', 'nD', 'kA', 'nA', 'nC']));
    const texts = () => page.locator('#cv g[data-e="cust"] text').allTextContents().then(l => l.map(t => t.replace(/\s+/g, ' ').trim()).filter(t => !/^(Cust|CHAR.*)$/.test(t)));
    assert.strictEqual(await page.evaluate(() => DISP.detail), 'all', 'a Physical Order model still opens at Logical Attribute Order'); assert.deepStrictEqual(await texts(), ['kB', 'kA', 'nD', 'nA', 'nC'], 'grouped'); assert.strictEqual(await page.locator('#cv g[data-e="cust"] .dv').count(), 1, 'with a divider');
    await page.evaluate(() => { DISP.detail = 'physical'; draw(); }); assert.deepStrictEqual(await texts(), ['kB (PK)', 'nD', 'kA (PK)', 'nA', 'nC'], 'one compartment in sequence order'); assert.strictEqual(await page.locator('#cv g[data-e="cust"] .dv').count(), 0, 'no divider');
    await optsOpen(page); await page.check('#dd-body [data-mo="ao:l"]'); await page.click('#dd-ok'); await until(page, () => !document.getElementById('dd').open); assert.strictEqual(await page.evaluate(() => DISP.detail), 'physical');
    assert.deepStrictEqual(errs, []); await quit(app);
  });

  test('attrorder6: an independent physical model: its Table Editor Up and Down are free across keys whatever the logical Attribute Order, the DDL tab and the script follow the grid, the logical sequence stays', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e))); await open(page, model()); // Logical Order
    await physView(page); await stub(app, 'showMessageBox', { response: 0 }); await page.evaluate(() => CMDS.makeIndependent()); await until(page, () => isOwned(M));
    assert.strictEqual(await page.evaluate(() => M.e[0].a.map(a => a.n).join()), 'kB,kA,nD,nA,nC', 'the physical model starts from the logical sequence (Generate Physical Model copies it)');
    await grid(page); assert.strictEqual(await state(page), '-D UD UD UD U-', 'free: Up on the first non-key'); await page.click('#ee [data-aup="2"]'); await page.click('#ee [data-aup="1"]'); assert.deepStrictEqual(await rows(page), ['nD', 'kB', 'kA', 'nA', 'nC']);
    await page.click('#ee [data-et=ddl]'); const ddl = await page.textContent('#ee pre.ddl'); assert.ok(ddl.indexOf('nD') < ddl.indexOf('kB') && ddl.indexOf('kB') < ddl.indexOf('kA'), 'the DDL tab follows the grid before OK: ' + ddl); assert.ok(/PRIMARY KEY \("?kB"?, "?kA"?\)/.test(ddl), 'the key lists its columns in the sequence');
    await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    const script = await page.evaluate(() => sql(M, 'postgres')); assert.ok(script.indexOf('nD') < script.indexOf('kB') && script.indexOf('kB') < script.indexOf('kA') && script.indexOf('kA') < script.indexOf('nA'), 'Build Database Script writes the columns in the grid order');
    assert.strictEqual(await page.evaluate(() => rootOf(M).e.find(e => e.id === 'cust').a.map(a => a.n).join()), 'kB,kA,nD,nA,nC', 'the logical sequence is untouched');
    assert.deepStrictEqual(errs, []); await quit(app);
  });

  test('attrorder7: a physical model that follows the logical one shares its sequence, so its Table Editor follows the logical Attribute Order', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await open(page, model()); await physView(page); await grid(page); assert.strictEqual(await state(page), '-D U- -D UD U-', 'Logical Order: the keys stay on top'); await cancelEe(page);
    await open(page, model('p')); await physView(page); await grid(page); assert.strictEqual(await state(page), '-D UD UD UD U-', 'Physical Order: free');
    assert.deepStrictEqual(errs, []); await quit(app);
  });

  test('attrorder8: the Move tool refusal matrix: refused when the Display Level kind differs from the Attribute Order, allowed when they match, the physical view never refused', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const HEAD = 28, ROW = 20, rowPos = (page, ent, attr) => page.evaluate(([ent, attr]) => { const e = M.e.find(x => x.n === ent), box = document.querySelector(`#cv g[data-e="${e.id}"] .box`).getBoundingClientRect(), s = V.s, level = ctx().detail, i = e.a.findIndex(a => a.n === attr);
      let ly; if (level === 'physical' || VIEW === 'physical') ly = 28 + i * 20 + 13; else { const ks = e.a.filter(a => a.pk), os = e.a.filter(a => !a.pk), a = e.a[i]; ly = a.pk ? 28 + ks.indexOf(a) * 20 + 13 : 28 + ks.length * 20 + (ks.length ? 9 : 3) + os.indexOf(a) * 20 + 10; }
      return { x: box.left + 70 * s, y: box.top + ly * s }; }, [ent, attr]);
    const drag = async (from, to) => { await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 }); await page.mouse.move(to.x, to.y, { steps: 4 }); await page.mouse.up(); };
    const run = async (order, level, view) => {
      await open(page, model(order, ['kA', 'nA', 'nD'])); if (view) await physView(page); await page.evaluate(([l, v]) => { DISP[v ? 'pdetail' : 'detail'] = l; draw(); }, [level, view]); await cmd(page, 'moveTool'); await spy(app);
      await drag(await rowPos(page, 'Cust', 'nD'), await rowPos(page, 'Ord', 'nB')); await until(page, () => true); await new Promise(r => setTimeout(r, 250));
      return { moved: !(await seq(page)).includes('nD'), boxes: await boxes(app) };
    };
    for (const [order, level, refused] of [['p', 'physical', false], ['l', 'all', false], ['p', 'all', true], ['l', 'physical', true]]) {
      const r = await run(order, level, false);
      if (refused) { assert.deepStrictEqual(r.boxes, [[REFUSED, 'warning', 'OK']], `${order}/${level}: refused with the warning box`); assert.ok(!r.moved, 'and nothing moved'); } else { assert.deepStrictEqual(r.boxes, [], `${order}/${level}: no box`); assert.ok(r.moved, `${order}/${level}: moved`); }
    }
    for (const [order, level] of [['p', 'physical'], ['l', 'physical'], ['p', 'all'], ['l', 'all']]) { const r = await run(order, level, true); assert.deepStrictEqual(r.boxes, [], `physical view, ${order}: never refused`); }
    assert.deepStrictEqual(errs, []); await quit(app);
  });

  test('attrorder9: refused even when the sequence already is keys first, and Ctrl+V of an attribute is refused the same way', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await open(page, model('p', ['kA', 'nA', 'nD'])); await cmd(page, 'moveTool'); await spy(app);
    const pos = await page.evaluate(() => { const box = document.querySelector('#cv g[data-e="cust"] .box').getBoundingClientRect(); return { x: box.left + 70 * V.s, y: box.top + (28 + 20 + 9 + 10) * V.s }; });
    await page.mouse.click(pos.x, pos.y); await page.keyboard.press('Control+c'); await page.locator('#cv g[data-e="ord"] .hd').click({ position: { x: 6, y: 6 } }); await page.keyboard.press('Control+v'); await new Promise(r => setTimeout(r, 250));
    assert.deepStrictEqual(await boxes(app), [[REFUSED, 'warning', 'OK']]); assert.strictEqual(await seq(page, 'ord'), 'oK,nB,nC', 'nothing pasted');
    assert.deepStrictEqual(errs, []); await quit(app);
  });

  test('attrorder10: Help > Options > Application > Column Order is wired: New Model gives a new model its Attribute Order, Reverse Engineer an imported one', async () => {
    const ud = tmp(), f = path.join(tmp(), 't.sql'); fs.writeFileSync(f, 'CREATE TABLE tm (a int, id int NOT NULL PRIMARY KEY, b int, c int);');
    let { app, page } = await launch(ud, { panel: false, undoPrompts: true }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await cmd(page, 'options'); await until(page, () => document.getElementById('opt').open);
    assert.ok(await page.isChecked('[data-k="co.new"][value=l]'), 'New Model: Logical Order by default'); assert.ok(await page.isChecked('[data-k="co.re"][value=p]'), 'Reverse Engineer: Physical Order by default');
    await page.check('[data-k="co.new"][value=p]'); await page.check('[data-k="co.re"][value=l]'); await page.click('#opt-ok'); await until(page, () => !document.getElementById('opt').open);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(ud, 'options.json'), 'utf8'))['co.new'], 'p', 'stored in the user options');
    await cmd(page, 'new'); assert.strictEqual(await page.evaluate(() => M.opt && M.opt.attrOrder), 'p', 'a new model gets Physical Order');
    await cmd(page, 'importSql'); await until(page, () => document.getElementById('isql').open); await page.selectOption('#isql-platform', 'postgres'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await page.click('#isql-choose'); await until(page, () => document.getElementById('isql-path').value);
    await page.click('#isql-ok'); await until(page, () => document.getElementById('isql-log').open); assert.strictEqual(await page.evaluate(() => M.e[0].a.map(a => a.n).join()), 'id,a,b,c'); assert.strictEqual(await page.evaluate(() => M.opt && M.opt.attrOrder), undefined, 'Reverse Engineer = Logical Order: a Logical Order model');
    assert.deepStrictEqual(errs, []); await quit(app);
  });
};
