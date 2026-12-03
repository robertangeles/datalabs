// Browser tests: the nine macros through the real macro host (sandbox window) and the real dialogs. An automation script cannot be undone: there is no undo step to test, the history is cleared.
const assert = require('assert');
const { launch, stub, tmp, until } = require('../helpers');
const MD = require('../../model.js');

const model = () => {
  const A = (id, n, t, pk) => ({ id, n, t, pk: !!pk });
  const M = { v: 2, target: 'postgres', name: 'Layout', views: [], r: [], e: [
    { id: 'src', n: 'Src', x: 500, y: 100, a: [A('src_id', 'SrcId', 'INTEGER', 1), A('src_n', 'SName', 'VARCHAR(10)')] },
    { id: 'dst', n: 'Dst', x: 900, y: 100, a: [A('d1', 'DId', 'INTEGER', 1), A('d2', 'DName', 'CHAR(10)', 1), A('d3', 'DNote', 'CHAR(10)', 1), A('d4', 'SName', 'VARCHAR(10)'), A('d5', 'SNote', 'VARCHAR(10)')] },
    { id: 'third', n: 'Third', x: 700, y: 300, a: [A('t1', 'TId', 'INTEGER', 1), A('t4', 'SNote', 'VARCHAR(10)'), A('t3', 'DName', 'CHAR(10)')] },
  ] };
  MD.addRel(M, 'dst', 'src');
  return M;
};
const load = (page, m) => page.evaluate(x => { load(x, null, true); }, m);
const select = (page, ids) => page.evaluate(l => { multi.clear(); l.forEach(i => multi.add(i)); sel = l[0] || null; }, ids);
const picked = page => page.evaluate(() => [...new Set([...multi, ...(sel ? [sel] : [])])]);
const open = async page => { await page.click('#rtabs [data-tab=team]'); await page.click('#explorer [data-extab=macros]'); await until(page, () => document.querySelectorAll('#explorer [data-macrow]').length >= 6); };
// right-click Run Macro, answer the dialog with `fill` (a function of the page), wait for the log
const runMacro = async (page, name, fill) => {
  const ref = await page.evaluate(n => 'x:' + MACRO_EXAMPLES.findIndex(e => e.name === n), name);
  await page.click(`#explorer [data-macrow="${ref}"]`, { button: 'right' }); await page.click('.menu .mi:has-text("Run Automation Script")');
  if (fill) { await until(page, () => document.getElementById('ask').open); await fill(page); await page.click('#ask-ok'); }
  await until(page, () => /The model was/.test(document.getElementById('mac-log').textContent) || document.getElementById('mac-err').textContent);
  const log = await page.textContent('#mac-log'), err = await page.textContent('#mac-err'); await page.click('#mac-close'); return { log, err };
};
const radio = (page, key, value) => page.check(`#ask input[data-ask=${key}][value="${value}"]`);
const close = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };

module.exports = test => {
  test('automation-layout1: Merge, Line Up, Highlight and Select Parents and Children through the automation script host', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await load(page, model()); await open(page);
    // Select Parents and Children: dialog Parents + Children both ticked; Dst selected -> Dst and its child Src are selected, nothing else changes
    await select(page, ['dst']); const before = await page.evaluate(() => JSON.stringify(M));
    let r = await runMacro(page, 'Select Parents and Children', async p => { assert.deepStrictEqual(await p.locator('#ask input[type=checkbox]').evaluateAll(c => c.map(x => [x.parentElement.textContent.trim(), x.checked])), [['Parents', true], ['Children', true]]); });
    assert.deepStrictEqual([r.err, await picked(page)], ['', ['dst', 'src']]); assert.strictEqual(await page.evaluate(() => JSON.stringify(M)), before, 'the model is not changed'); assert.ok(/was not changed/.test(r.log));
    await select(page, []); r = await runMacro(page, 'Select Parents and Children', async () => {}); assert.ok(r.log.includes('Select one or more entities first.'), r.log); assert.deepStrictEqual(await picked(page), [], 'nothing selected stays nothing selected');
    // Line Up Selected Entities on the Left: no dialog, x 500 for all three, y unchanged
    await select(page, ['src', 'dst', 'third']);
    r = await runMacro(page, 'Line Up Selected Entities on the Left'); assert.deepStrictEqual(await page.evaluate(() => M.e.map(e => [e.x, e.y])), [[500, 100], [500, 100], [500, 300]]); assert.deepStrictEqual(await picked(page), ['src', 'dst', 'third'], 'the selection stays');
    // Auto-Color: only Src (it has the foreign key attributes) is purple, and nothing is selected afterwards
    r = await runMacro(page, 'Highlight Entities with Foreign Keys'); assert.deepStrictEqual(await page.evaluate(() => M.e.map(e => e.bg || null)), ['#ff00ff', null, null]); assert.deepStrictEqual(await picked(page), []);
    await page.evaluate(() => draw()); assert.strictEqual(await page.locator('g[data-e="src"] rect.box').evaluate(e => getComputedStyle(e).fill), 'rgb(255, 0, 255)', 'drawn purple');
    // Auto-Combine: Third then Dst
    await select(page, ['third', 'dst']);
    r = await runMacro(page, 'Merge Selected Entities'); assert.strictEqual(r.err, '');
    assert.deepStrictEqual(await page.evaluate(() => [M.e.length, M.r.length, M.e.map(e => e.n)]), [2, 0, ['Src', 'Dst_Third_']]);
    assert.deepStrictEqual(await page.evaluate(() => M.e[1].a.map(a => (a.pk ? '*' : '') + a.n)), ['*Third_TId', 'Third_SNote', 'Third_DName', '*Dst_DId', '*Dst_DName', '*Dst_DNote', 'Dst_SName', 'Dst_SNote']);
    assert.deepStrictEqual(await page.evaluate(() => M.e[0].a.map(a => a.n)), ['SrcId', 'SName'], 'the foreign keys of Src went with Dst'); assert.deepStrictEqual(await picked(page), [], 'no stale selection of the deleted entities');
    assert.ok(await page.locator('g[data-e]').count() === 2, 'two entities are drawn');
    // not undoable: the history was cleared
    assert.deepStrictEqual(await page.evaluate(() => [hi, hist.length]), [0, 1], 'an automation script is not undoable: the history was cleared, there is no undo step');
    assert.deepStrictEqual(errs, []); await close(app);
  });

  test('automation-layout2: Sort Attributes by Name, Move Keys to the Top, Describe Lookup Entities', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const M = model(); M.e[2].n = 'ThirdType'; M.opt = { attrOrder: 'p' }; await load(page, M); await open(page); // a Physical Order model: Logical Order sorts inside the key group instead (test/automation-layout.test.js)
    // Sort Attributes by Name: dialog Tables (Selected tables default) and Sort by (Attribute name default)
    await select(page, ['third']); const dstBefore = await page.evaluate(() => M.e[1].a.map(a => a.n));
    let r = await runMacro(page, 'Sort Attributes by Name', async p => {
      assert.deepStrictEqual(await p.locator('#ask input[type=radio]').evaluateAll(c => c.map(x => [x.value, x.checked])), [['Selected tables', true], ['All tables', false], ['Attribute name', true], ['Column name', false]]); });
    assert.deepStrictEqual(await page.evaluate(() => M.e[2].a.map(a => a.n)), ['DName', 'SNote', 'TId'], 'every attribute alphabetical, the key TId too'); assert.ok(/Sorted\./.test(r.log)); assert.deepStrictEqual(await page.evaluate(() => M.e[1].a.map(a => a.n)), dstBefore, 'other tables untouched');
    // Move Keys to the Top: both boxes start ticked
    await page.evaluate(() => { const t = M.e.find(e => e.id === 'third'); t.a = ['DName', 'SNote', 'TId'].map(n => t.a.find(a => a.n === n)); commit(); }); await select(page, ['third']);
    r = await runMacro(page, 'Move Keys to the Top', async p => { assert.deepStrictEqual(await p.locator('#ask input[type=checkbox]').evaluateAll(c => c.map(x => [x.parentElement.textContent.trim(), x.checked])), [['Foreign keys', true], ['Primary keys', true]]); });
    assert.deepStrictEqual(await page.evaluate(() => M.e.find(e => e.id === 'third').a.map(a => a.n)), ['TId', 'DName', 'SNote'], 'the primary key column is first, the others keep their order (it was DName, SNote, TId)'); assert.ok(/Moved\./.test(r.log));
    // Describe Lookup Entities: no dialog; its text; Src (no Type) and ThirdType (Type stripped)
    await select(page, ['src', 'third']); r = await runMacro(page, 'Describe Lookup Entities');
    assert.deepStrictEqual(await page.evaluate(() => M.e.map(e => e.d || null)), ['Lists the kinds of Src.', null, 'Lists the kinds of Third.']);
    assert.deepStrictEqual(errs, []); await close(app);
  });

  test('automation-layout3: Rename Indexes asks its dialog, previews, renames; hostile names stay text', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const M = model(); M.e[1].n = '<img src=x onerror=window.__x=1>_"x'; await load(page, M); await open(page); await select(page, ['dst']);
    const fill = opts => async p => {
      assert.deepStrictEqual(await p.locator('#ask legend').allTextContents(), ['Tables', 'Indexes', 'Base name', 'Numbering']);
      assert.deepStrictEqual(await p.locator('#ask input[type=radio]').evaluateAll(c => c.filter(x => x.checked).map(x => x.value)), ['Selected tables', 'Primary key', 'Current name', '1, 2, 3'], 'the defaults');
      await radio(p, 'using', 'Table name'); await p.fill('#ask [data-ask=prefix]', 'IX_'); await p.fill('#ask [data-ask=suffix]', '_x'); await p.check('#ask [data-ask=inc]'); if (opts.preview) await p.check('#ask [data-ask=preview]'); };
    let r = await runMacro(page, 'Rename Indexes', fill({ preview: true })); assert.ok(r.log.includes('-> IX_<img src=x onerror=window.__x=1>_"x1_x'), r.log); assert.ok(/was not changed/.test(r.log), 'Preview: nothing renamed');
    r = await runMacro(page, 'Rename Indexes', fill({})); assert.strictEqual(await page.evaluate(() => M.e[1].pkn), 'IX_<img src=x onerror=window.__x=1>_"x1_x', 'prefix + table name + 1 + suffix');
    assert.ok(/Renamed 1 index/.test(r.log)); assert.strictEqual(await page.evaluate(() => window.__x), undefined, 'nothing ran'); assert.strictEqual(await page.locator('#mac-log img, .ex-body img, #dgsvg img, svg img').count(), 0);
    // the messages
    r = await runMacro(page, 'Rename Indexes', async p => { await radio(p, 'using', 'Tablespace name'); }); assert.ok(r.log.includes('Tablespace name works only in a physical model.'));
    assert.deepStrictEqual(errs, []); await close(app);
  });

  test('automation-layout4: Detailed Display Style sets fonts, colour, display options and zoom, for a sub model and the main diagram', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const M = model(); M.diagrams = [{ id: 'sm', n: 'Sub', objs: [{ id: 'dst', x: 10, y: 10 }, { id: 'src', x: 300, y: 10 }] }]; M.e[0].bg = '#ff00ff'; await load(page, M); await open(page);
    // the main diagram: the viewer's display options
    let r = await runMacro(page, 'Detailed Display Style'); assert.strictEqual(r.err, '');
    assert.deepStrictEqual(await page.evaluate(() => [M.fonts, M.colors, DISP.types, DISP.dom, DISP.detail, document.getElementById('zoom').textContent, M.e[0].fc]), [{ nk: { b: true, u: true } }, { fnk: '#ff00ff' }, true, true, 'all', '50%', { fnk: '#000000' }], 'bold underlined non-key font, purple inherited colour, datatype and domain shown, 50%; black text on a purple entity');
    // a sub model keeps its own display options
    await page.evaluate(() => { DISP.types = false; DISP.dom = false; curDg = 'sm'; draw(); });
    r = await runMacro(page, 'Detailed Display Style'); assert.deepStrictEqual(await page.evaluate(() => [M.diagrams[0].disp.types, M.diagrams[0].disp.dom, DISP.types, DISP.dom]), [true, true, false, false], 'the active sub model got them, the viewer\'s options did not change');
    assert.deepStrictEqual(errs, []); await close(app);
  });
};
