// The lists a person works from show EVERY row of a model larger than the old caps (400 entities in the Golden Thread and the lineage tree, 80 columns, 3000 documentation rows,
// 40 conceptual checks and term usages, 300 glossary terms); a synthetic model, each step timed.
const assert = require('assert');
const { launch, stub, tmp, cmd, until } = require('../helpers'), { bigModel } = require('../bigmodel');

module.exports = test => {
  test('big-lists: Golden Thread, Data Lineage tree, documentation table, conceptual checks and glossary list every row of a big model', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(30000);
    const timed = async (label, f) => { const t = Date.now(), r = await page.evaluate(f); const ms = Date.now() - t; assert.ok(ms < 1500, `${label} took ${ms} ms`); return r; };
    // 450 entities, one with 100 columns, a system of 450 tables
    await page.evaluate(m => { load(m, null, true); }, bigModel({ ents: 450, rels: 0, own: 5 }));
    await page.evaluate(() => { const e = M.e[7]; for (let j = 0; j < 100; j++) e.a.push({ id: 'w' + j, n: 'Wide ' + j, t: 'CHAR(10)' }); commit(); M.systems = [{ id: 'sys1', n: 'Warehouse', tables: Array.from({ length: 450 }, (_, i) => ({ n: 'T' + String(i).padStart(3, '0'), cols: [{ n: 'c1', t: 'INT' }] })) }]; });
    await cmd(page, 'goldenThread'); await until(page, () => document.getElementById('gt').open);
    assert.strictEqual(await page.locator('#gt-list li').count(), 450, 'Golden Thread: every entity, not the first 400');
    await timed('Golden Thread column table', () => { document.querySelector(`#gt-list li[data-id="${M.e[7].id}"]`).click(); return 0; }); assert.ok(await page.locator('#gt-trace table tr').count() >= 106, 'Golden Thread: every column of a wide entity (not the first 80)');
    await page.keyboard.press('Escape');
    const ln = await timed('lineage tree', () => { for (const k of ['src', 'local', 'ents:L', 'other', 's:sys1', 'st:sys1']) LNS.open.add(k); const h = lnTreeHtml(); return [(h.match(/data-ln="e:/g) || []).length, (h.match(/data-ln="t:sys1:/g) || []).length]; });
    assert.deepStrictEqual(ln, [450, 450], 'Data Lineage tree: every entity and every table of a source system');
    // 3030 attributes in the documentation table
    await page.evaluate(m => { load(m, null, true); }, bigModel());
    await timed('documentation table', () => { openDocDialog(); return 0; }); assert.ok(await page.locator('#doc-table tr').count() >= 3030 + 90, 'documentation: every attribute (3030), not the first 3000'); await page.keyboard.press('Escape');
    // conceptual checks: 89 entities without a concept
    const li = await timed('conceptual checks', () => { M.concepts = [{ id: 'c0', n: 'Concept', e: M.e[0].id, x: 0, y: 0 }]; return (conceptChecks().match(/<li/g) || []).length; });
    assert.ok(li >= 89, `conceptual checks: all ${li} findings, not the first 40`);
    // glossary: 350 terms, one used by 60 columns
    await timed('glossary', () => { M.glossary = Array.from({ length: 350 }, (_, i) => ({ id: 'g' + i, term: 'Term ' + String(i).padStart(3, '0') })); M.e[0].a.slice(1, 28).forEach(a => { a.gt = 'Term 000'; }); M.e[1].a.slice(1, 28).forEach(a => { a.gt = 'Term 000'; }); M.e[2].a.slice(1, 8).forEach(a => { a.gt = 'Term 000'; }); glSel = 'g0'; glRender(); return 0; });
    assert.strictEqual(await page.locator('#gl-list tr[data-gl]').count(), 350, 'glossary: every term, not the first 300'); assert.ok(await page.locator('#gl-ed a[data-glgo]').count() >= 60, 'glossary: every column that uses the term, not the first 40');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
