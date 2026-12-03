// Browser tests: Straighten Lines (1), Ctrl+Page Down / Up in the explorer (2), Export RDF (Turtle) (3), Delete on several relationship lines (5), Case Shift while typing (6).
// (Sort Attributes by Name / Move Keys to the Top, item 4, are in e2e/automation-layout.js and test/automation-layout.test.js; the RDF text itself in test/rdf.test.js.)
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, until, toast, openDrop } = require('../helpers');
const RDF = require('../../rdf.js');
const quit = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
const spy = (app, response = 0) => app.evaluate(({ dialog }, r) => { globalThis.__box = []; dialog.showMessageBox = async (w, o) => { globalThis.__box.push(o.message); return { response: r }; }; }, response);
const boxes = app => app.evaluate(() => globalThis.__box.filter(m => m !== 'Save the RDF file here?')); // main asks once for a typed path (rdf-write.js tests that question); the other messages are what this file checks
const blur = page => page.evaluate(() => { document.activeElement && document.activeElement.blur && document.activeElement.blur(); });
const ENT = (id, n, x, y) => ({ id, n, x, y, a: [{ id: id + '1', n: n + 'Id', t: 'INTEGER', pk: true }, { id: id + '2', n: 'Note', t: 'VARCHAR(20)' }] });
const open = (page, m) => page.evaluate(m => { load(m, null, true); }, m);
const pick = (page, ...ids) => page.evaluate(ids => { ids = ids.map(i => (typeof i === 'number' ? M.r[i].id : i)); multi.clear(); sel = ids[0]; ids.forEach(i => multi.add(i)); panel(); draw(); }, ids);
const state = page => page.evaluate(() => JSON.stringify(M.r) + '|' + hist.length + '|' + hi);

module.exports = test => {
  test('Straighten Lines has Central (Ctrl+E), Vertical (Ctrl+L), Horizontal (Ctrl+H) and Reset; Central changes nothing, in the menu and by key, and adds no undo step', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await open(page, { v: 2, name: 'L', target: 'postgres', views: [], e: [ENT('p', 'P', 100, 100), ENT('c', 'C', 150, 400)], r: [{ id: 'r', p: 'p', c: 'c', ident: false, card: '1:N', opt: false, ls: 'elbow' }] });
    await page.click('#rtabs [data-tab=arrange]'); await page.evaluate(() => { multi.clear(); sel = 'p'; panel(); draw(); });
    await page.click('#bar .rp.on [data-drop=disposition]');
    assert.strictEqual(await page.locator('.menu .mi:disabled, .menu .mi[aria-disabled=true], .menu .mi.dis').count(), 4, 'all four greyed with no relationship selected'); await page.click('#bar .rp.on [data-drop=disposition]');
    await pick(page, 'r'); await page.click('#bar .rp.on [data-drop=disposition]');
    assert.deepStrictEqual(await page.locator('.menu .mi .ml').allTextContents(), ['Central', 'Vertical', 'Horizontal', 'Reset to Natural Docking Side(s)']);
    assert.deepStrictEqual(await page.locator('.menu .mi .mkey').allTextContents(), ['Ctrl+E', 'Ctrl+L', 'Ctrl+H', ''], 'the shortcuts of the tooltips');
    const before = await state(page); await page.locator('.menu .mi', { hasText: 'Central' }).click(); assert.strictEqual(await state(page), before, 'Central from the menu: no model change, no undo step');
    await blur(page); await page.keyboard.press('Control+E'); assert.strictEqual(await state(page), before, 'Ctrl+E: the same');
    await page.evaluate(() => { M.r[0].dk = { o: 'v', po: 0.1, co: -0.1 }; M.r[0].bd = [{ x: 1, y: 2 }]; M.r[0].ls = 'straight'; commit(); }); const s2 = await state(page); await page.keyboard.press('Control+E'); assert.strictEqual(await state(page), s2, 'Central on a docked, bent line: nothing either');
    assert.deepStrictEqual(errs, []); await quit(app);
  });

  test('Vertical makes ONE vertical segment at the middle of the overlap of the two boxes, nothing when they do not overlap; Reset drops bends and straightens an overlapping pair, else keeps the elbow', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const mk = (cx, cy) => ({ v: 2, name: 'L', target: 'postgres', views: [], e: [ENT('p', 'P', 100, 100), ENT('c', 'C', cx, cy)], r: [{ id: 'r', p: 'p', c: 'c', ident: false, card: '1:N', opt: false, ls: 'elbow' }] });
    const d = () => page.evaluate(() => document.querySelector('#cv g[data-r="r"] path.rel, #cv g[data-r="r"] path').getAttribute('d'));
    await open(page, mk(150, 400)); await pick(page, 'r'); assert.ok(/V[\d.]+H[\d.]+V/.test(await d()), 'before: a jogged elbow');
    await blur(page); await page.keyboard.press('Control+L'); const v = await d(); const m = /^M([\d.]+) [\d.]+V[\d.]+H([\d.]+)V[\d.]+$/.exec(v); assert.ok(m && m[1] === m[2], 'Ctrl+L: one vertical segment ' + v);
    const mid = await page.evaluate(() => { const p = M.e[0], c = M.e[1], w = e => DG.wOf(ctx(), e); return (Math.max(p.x, c.x) + Math.min(p.x + w(p), c.x + w(c))) / 2; }); assert.ok(Math.abs(+m[1] - mid) < 1e-6, 'at the middle of the x overlap');
    assert.strictEqual(await page.evaluate(() => hi - (hist.length - 1)), 0, 'one undo step'); await page.keyboard.press('Control+Z'); assert.ok(/V[\d.]+H[\d.]+V/.test(await d()) && !(await page.evaluate(() => M.r[0].dk)), 'undo gives the elbow back');
    await open(page, mk(600, 400)); await pick(page, 'r'); const s = await state(page); await blur(page); await page.keyboard.press('Control+L'); assert.strictEqual(await state(page), s, 'boxes that do not overlap on x: Ctrl+L changes nothing');
    await page.evaluate(() => { M.r[0].dk = { s: 'b' }; M.r[0].bd = [{ x: 5, y: 5 }]; commit(); }); await openDrop(page, 'disposition'); await page.locator('.menu .mi', { hasText: 'Reset to Natural' }).click();
    assert.deepStrictEqual(await page.evaluate(() => [M.r[0].dk, M.r[0].bd]), [undefined, undefined], 'Reset, no overlap: docking and bends gone, the natural elbow stays');
    await open(page, mk(150, 400)); await pick(page, 'r'); await page.evaluate(() => { M.r[0].dk = { s: 'r' }; M.r[0].bd = [{ x: 5, y: 5 }]; commit(); }); await page.click('#bar .rp.on [data-drop=disposition]'); await page.locator('.menu .mi', { hasText: 'Reset to Natural' }).click();
    assert.ok(/^M[\d.]+ [\d.]+V[\d.]+H[\d.]+V[\d.]+$/.test(await d()) && (await page.evaluate(() => M.r[0].dk.o)) === 'v' && !(await page.evaluate(() => M.r[0].bd)), 'Reset, overlapping: the straight segment in the middle of the overlap');
    assert.deepStrictEqual(errs, []); await quit(app);
  });

  test('Ctrl+Page Down / Up with the explorer focused cycle Data Model, Data Dictionary, Data Lineage, Automation Scripts both ways; Data Lineage with no flow asks a question; the diagram focused: nothing', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await open(page, { v: 2, name: 'T', target: 'postgres', views: [], e: [], r: [] }); const tab = () => page.evaluate(() => SH.X.tab);
    await spy(app, 1); await page.focus('#explorer [data-extab=macros]'); assert.strictEqual(await tab(), 'model', 'starts on the first tab');
    const seen = []; for (let i = 0; i < 6; i++) { await page.keyboard.press('Control+PageDown'); await page.waitForTimeout(120); seen.push(await tab()); }
    assert.deepStrictEqual(seen, ['dict', 'lineage', 'macros', 'model', 'dict', 'lineage'], 'Page Down: to the right, wrapping round');
    assert.strictEqual((await boxes(app)).filter(x => /no data flows to show yet/.test(x)).length, 2, 'each entry into Data Lineage asked');
    assert.ok((await boxes(app)).every(x => x === 'There are no data flows to show yet. Create one now?'), 'the question');
    const up = []; for (let i = 0; i < 6; i++) { await page.keyboard.press('Control+PageUp'); await page.waitForTimeout(120); up.push(await tab()); }
    assert.deepStrictEqual(up, ['dict', 'model', 'macros', 'lineage', 'dict', 'model'], 'Page Up: to the left, wrapping round');
    await page.evaluate(() => { SH.X.tab = 'macros'; SH.exRender(); }); await blur(page); await page.keyboard.press('Control+PageDown'); await page.keyboard.press('Control+PageUp'); assert.strictEqual(await tab(), 'macros', 'the diagram focused: the explorer tab does not change');
    assert.deepStrictEqual(errs, []); await quit(app);
  });

  const rdfModel = { v: 2, name: 'R', target: 'postgres', views: [], e: [{ id: 'c', n: 'Customer', x: 80, y: 60, d: 'A person.', a: [{ id: 'c1', n: 'Id', t: 'INTEGER', pk: true }, { id: 'c2', n: 'Email', t: 'VARCHAR(100)', nn: true }] }, ENT('o', 'Orders', 400, 60)], r: [] };
  test('Exchange > Export File > Export RDF (Turtle): the dialog, its defaults, the file, and the messages', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e))); const dir = tmp();
    await open(page, rdfModel); await page.evaluate(() => { addRel(M, 'c', 'o'); commit(); });
    await openDrop(page, 'exportFile'); assert.deepStrictEqual(await page.locator('.menu .mi .ml').allTextContents(), ['Export Diagram Metadata', 'Export SQL…', 'XML File', 'Export RDF (Turtle)…']); // three entries plus Export SQL
    assert.deepStrictEqual(await page.locator('.menu .mi.off .ml').allTextContents(), ['Export Diagram Metadata'], 'greyed: not built'); await page.locator('.menu .mi', { hasText: 'XML File' }).hover(); assert.deepStrictEqual(await page.locator('.menu[data-level="1"] .mi .ml, .menu:nth-of-type(2) .mi .ml').allTextContents().then(a => [...new Set(a)]), ['Document Type Definition (DTD)', 'XML Schema (XSD) Generation']); await page.locator('.menu .mi', { hasText: 'Export RDF' }).click();
    await until(page, () => document.getElementById('rdf').open);
    assert.strictEqual(await page.inputValue('#rdf-base'), RDF.DEFAULT_BASE, 'the Base IRI default'); assert.strictEqual(await page.isChecked('#rdf-skos'), false, 'Include SKOS terms starts unticked');
    assert.ok(/[\\/]_\d{8}T\d{4}\.ttl$/.test(await page.inputValue('#rdf-file')), 'the default file: _ + local time yyyyMMddTHHmm + .ttl: ' + await page.inputValue('#rdf-file'));
    assert.deepStrictEqual(await page.locator('#rdf menu button').allTextContents(), ['Export', 'Cancel', 'Help']);
    await spy(app); const f = path.join(dir, 'out.ttl'); await page.fill('#rdf-file', f); await page.check('#rdf-skos'); await page.click('#rdf-ok'); await until(page, () => !document.getElementById('rdf').open);
    const text = fs.readFileSync(f, 'utf8'), want = await page.evaluate(() => RDF.turtle(M, { base: document.getElementById('rdf-base').value, skos: true }));
    assert.strictEqual(text.replace(/dcterms:created "[^"]+"/, ''), want.replace(/dcterms:created "[^"]+"/, ''), 'the file is what RDF.turtle writes, SKOS box ticked'); assert.ok(text.includes('\r\n:EnterpriseGlossary a skos:ConceptScheme'));
    assert.deepStrictEqual(await boxes(app), [`RDF Turtle file saved to:\n${f}`], 'the success message');
    // a path that cannot be written: the failure message, no file; an existing file is not replaced
    await page.evaluate(() => rdfOpen()); await until(page, () => document.getElementById('rdf').open); const bad = path.join(dir, 'nodir', 'x.ttl'); await page.fill('#rdf-file', bad); await page.click('#rdf-ok');
    await until(page, () => true); await page.waitForTimeout(300); const b = await boxes(app); assert.ok(/^RDF export failed:\n.+/.test(b[1]) && !fs.existsSync(bad), 'RDF export failed: + the reason, no file: ' + b[1]);
    await page.fill('#rdf-file', f); await page.click('#rdf-ok'); await page.waitForTimeout(300); assert.strictEqual((await boxes(app))[2], 'RDF export failed:\nThe file already exists.'); assert.strictEqual(fs.readFileSync(f, 'utf8'), text, 'the earlier file is untouched');
    await page.fill('#rdf-file', path.join(dir, 'x.txt')); await page.click('#rdf-ok'); await page.waitForTimeout(300); assert.ok(/must be a full path ending in \.ttl/.test((await boxes(app))[3]), 'only .ttl'); assert.ok(!fs.existsSync(path.join(dir, 'x.txt')));
    // a Base IRI that is not an IRI never reaches the file
    await page.fill('#rdf-file', path.join(dir, 'y.ttl')); await page.fill('#rdf-base', 'https://x/<script>'); await page.click('#rdf-ok'); assert.ok(/Base IRI/.test(await page.textContent('#rdf p.chk-error')) && !fs.existsSync(path.join(dir, 'y.ttl')), 'a bad Base IRI is refused in the dialog');
    await page.click('#rdf-cancel'); assert.strictEqual(await page.evaluate(() => document.getElementById('rdf').open), false);
    await page.selectOption('#viewmode', 'physical'); await page.evaluate(() => rdfOpen()); assert.ok(/logical model/.test(await toast(page)) && !(await page.evaluate(() => document.getElementById('rdf').open)), 'the physical model is not exported: a short message');
    assert.deepStrictEqual(errs, []); await quit(app);
  });

  test('Delete on several relationship lines asks once; No deletes nothing; Yes deletes all and their foreign keys; Make Foreign Keys Native keeps the columns; one undo step', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const setup = async () => { await open(page, { v: 2, name: 'D', target: 'postgres', views: [], e: [ENT('a', 'A', 80, 60), ENT('b', 'B', 400, 60), ENT('c', 'C', 80, 360)], r: [] }); await page.evaluate(() => { addRel(M, 'a', 'b'); addRel(M, 'a', 'c'); addRel(M, 'b', 'c'); commit(); }); };
    const fks = () => page.evaluate(() => M.e.flatMap(e => e.a).filter(a => a.fk).length), attrs = () => page.evaluate(() => M.e.flatMap(e => e.a).length), q = () => page.evaluate(() => document.getElementById('reldel-q').textContent);
    await setup(); const n0 = await attrs(); assert.strictEqual(await fks(), 3);
    await pick(page, 0, 1); const ids = await page.evaluate(() => M.r.map(r => r.id)); await blur(page); await page.keyboard.press('Delete'); await until(page, () => document.getElementById('reldel').open);
    assert.strictEqual(await q(), 'Are you sure you want to delete the selected relationships?'); assert.strictEqual(await page.isChecked('#reldel-native'), false, 'Make Foreign Keys Native starts unticked'); assert.strictEqual(await page.locator('#reldel-native').evaluate(c => c.parentElement.textContent.trim()), 'Make Foreign Keys Native');
    assert.deepStrictEqual(await page.locator('#reldel button').allTextContents(), ['Yes', 'No']);
    await page.click('#reldel-no'); assert.deepStrictEqual(await page.evaluate(() => [M.r.length, [...multi].sort()]), [3, [ids[0], ids[1]].sort()], 'No: nothing deleted, the lines stay selected');
    const h0 = await page.evaluate(() => hist.length); await page.keyboard.press('Delete'); await until(page, () => document.getElementById('reldel').open); await page.click('#reldel-yes'); await until(page, () => !document.getElementById('reldel').open);
    assert.deepStrictEqual(await page.evaluate(() => M.r.map(r => r.id)), [ids[2]], 'the two selected lines are deleted, the third stays'); assert.strictEqual(await attrs(), n0 - 2, 'their migrated foreign keys are removed'); assert.strictEqual(await page.evaluate(() => hist.length), h0 + 1, 'one undo step');
    await page.keyboard.press('Control+Z'); assert.deepStrictEqual([await page.evaluate(() => M.r.length), await attrs()], [3, n0], 'one Ctrl+Z gives them all back');
    await setup(); await pick(page, 0, 1, 2); await blur(page); await page.keyboard.press('Delete'); await until(page, () => document.getElementById('reldel').open); await page.check('#reldel-native'); await page.click('#reldel-yes'); await until(page, () => !document.getElementById('reldel').open);
    assert.deepStrictEqual([await page.evaluate(() => M.r.length), await attrs(), await fks()], [0, n0, 0], 'ticked: the lines are gone and the columns stay as plain attributes');
    // one line: the single-line text (the relationship has no name here: the name before the comma is empty)
    await setup(); await pick(page, 0); await blur(page); await page.keyboard.press('Delete'); await until(page, () => document.getElementById('reldel').open); assert.strictEqual(await q(), 'Are you sure you want to delete the relationship , \nparent: A -> child: B?'); await page.click('#reldel-no');
    assert.deepStrictEqual(errs, []); await quit(app);
  });

  const shifted = (cs) => ({ v: 2, name: 'C', target: 'postgres', views: [], ...(cs ? { opt: { caseShift: cs } } : {}), e: [{ id: 'e1', n: 'Customer', x: 80, y: 60, a: [{ id: 'a1', n: 'Id', t: 'INTEGER', pk: true }, { id: 'a2', n: 'Other', t: 'VARCHAR(20)' }] }], r: [] });
  test('Upper Case shifts the Entity Editor names as they are typed (entity, table, attribute), keeps the cursor, and leaves existing names and Preserve alone', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await open(page, shifted('upper')); await page.evaluate(() => openEe('e1')); await until(page, () => document.getElementById('ee').open);
    assert.strictEqual(await page.inputValue('#ee [data-p=n]'), 'Customer', 'an existing name is not converted by the setting');
    await page.fill('#ee [data-p=n]', ''); await page.locator('#ee [data-p=n]').pressSequentially('mixedEnt'); assert.strictEqual(await page.inputValue('#ee [data-p=n]'), 'MIXEDENT', 'upper-cased while typing, before OK');
    assert.strictEqual(await page.evaluate(() => eeD.n), 'MIXEDENT', 'the draft holds the shifted name');
    await page.evaluate(() => { const i = document.querySelector('#ee [data-p=n]'); i.setSelectionRange(2, 2); }); await page.keyboard.type('ab'); assert.deepStrictEqual(await page.evaluate(() => { const i = document.querySelector('#ee [data-p=n]'); return [i.value, i.selectionStart]; }), ['MIABXEDENT', 4], 'the cursor stays where the typing is');
    await page.fill('#ee [data-p=pn]', ''); await page.locator('#ee [data-p=pn]').pressSequentially('tblName'); assert.strictEqual(await page.inputValue('#ee [data-p=pn]'), 'TBLNAME', 'the table name too');
    await page.click('#ee [data-et=attrs]'); const row = page.locator('#ee tr.attr').nth(1).locator('input').first(); await row.fill(''); await row.pressSequentially('mixedAttr'); assert.strictEqual(await row.inputValue(), 'MIXEDATTR', 'attribute name');
    await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open); assert.deepStrictEqual(await page.evaluate(() => [M.e[0].n, M.e[0].a.map(a => a.n)]), ['MIABXEDENT', ['Id', 'MIXEDATTR']], 'OK keeps the names as shown; Id was not typed and stays');
    for (const [cs, want] of [[undefined, 'mixedEnt'], ['preserve', 'mixedEnt'], ['lower', 'mixedent']]) { await open(page, shifted(cs)); await page.evaluate(() => openEe('e1')); await until(page, () => document.getElementById('ee').open); await page.fill('#ee [data-p=n]', 'mixedEnt'); assert.strictEqual(await page.inputValue('#ee [data-p=n]'), want, String(cs)); await page.click('#ee-cancel'); await page.waitForTimeout(100); if (await page.evaluate(() => document.getElementById('reldel') && document.getElementById('reldel').open)) await page.click('#reldel-yes'); await page.evaluate(() => { const e = document.getElementById('ee'); if (e.open) e.close(); }); }
    assert.deepStrictEqual(errs, []); await quit(app);
  });

  test('the Insert-tool in-place editors (entity name, attribute name) and the Attribute Editor shift live; Paste is not shifted', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await open(page, shifted('upper')); await page.evaluate(() => { sel = 'e1'; panel(); draw(); inlineName('e1'); }); await until(page, () => !!document.getElementById('inl'));
    await page.keyboard.type('inlineEnt'); assert.strictEqual(await page.inputValue('#inl'), 'INLINEENT', 'the in-place entity editor shows the shifted text while typing'); await page.keyboard.press('Enter');
    await until(page, () => M.e[0].n === 'INLINEENT'); await until(page, () => !!document.getElementById('inla-n')); await page.keyboard.type('inlineAttr'); assert.strictEqual(await page.inputValue('#inla-n'), 'INLINEATTR', 'the in-place attribute editor too'); await page.keyboard.press('Escape');
    await page.evaluate(() => openEe('e1')); await until(page, () => document.getElementById('ee').open); await page.click('#ee [data-et=attrs]'); await page.locator('#ee [data-ae="1"]').click(); await until(page, () => document.getElementById('ae').open);
    await page.fill('#ae [data-ap=n]', ''); await page.locator('#ae [data-ap=n]').pressSequentially('viaEditor'); assert.strictEqual(await page.inputValue('#ae [data-ap=n]'), 'VIAEDITOR', 'the Attribute Editor name'); await page.click('#ae-cancel'); await page.evaluate(() => { const e = document.getElementById('ee'); if (e.open) e.close(); });
    // Paste: the names arrive as they were
    await page.evaluate(() => { multi.clear(); sel = 'e1'; M.e[0].n = 'MixedCase'; M.e[0].a[0].n = 'lowerId'; commit(); CMDS.copy(); CMDS.paste(); });
    assert.deepStrictEqual(await page.evaluate(() => [M.e.length, M.e[1] && M.e[1].n.replace(/_?\d*$/, ''), M.e[1] && M.e[1].a[0].n]), [2, 'MixedCase', 'lowerId'], 'the pasted entity keeps its case although Upper Case is set');
    assert.deepStrictEqual(errs, []); await quit(app);
  });
};
