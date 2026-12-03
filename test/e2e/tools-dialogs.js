// Browser tests: the XML Schema Generation wizard, Export Image, Find and Replace Names, Reverse Engineer pages 2-5, the Spell Checker macro.
const assert = require('assert'), fs = require('fs'), path = require('path'), cp = require('child_process');
const { launch, stub, tmp, until, cmd } = require('../helpers');
const { sample } = require('../fixtures');

const loadModel = (page, m) => page.evaluate(x => { load(x, null, true); }, m);
const close = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
const smallModel = () => {
  const E = (id, n, extra = {}) => ({ id, n, x: 0, y: 0, a: [{ id: id + '_k', n: n + ' Id', t: 'INTEGER', pk: true }, { id: id + '_s', n: 'Status', t: 'CHAR(10)' }], ...extra });
  const M = { v: 2, target: 'postgres', name: 'Shop', views: [], e: [E('cu', 'Customer', { d: 'Buyers; a customer pays' }), E('co', 'Customer Order'), E('ol', 'Order Line')], r: [] };
  require('../../model.js').addRel(M, 'cu', 'co', {}); require('../../model.js').addRel(M, 'co', 'ol', {});
  M.e[0].x = 40; M.e[0].y = 40; M.e[1].x = 320; M.e[1].y = 40; M.e[2].x = 600; M.e[2].y = 40;
  return M;
};
const xmllint = (() => { try { cp.execFileSync('xmllint', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

module.exports = test => {
  test('tools4: XML Schema Generation wizard: four pages, the options reach the schema, Preview, Finish writes the file; hostile text is refused', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await loadModel(page, smallModel()); const f = path.join(tmp(), 's.xsd'); await stub(app, 'showSaveDialog', { canceled: false, filePath: f });
    await cmd(page, 'exportXsd'); await until(page, () => document.getElementById('xw').open);
    assert.ok((await page.textContent('#xw h3')).includes('Page 1 of 4'));
    await page.fill('#xw [data-xw=encoding]', 'ISO-8859-1'); await page.check('#xw [name=xw-sa][value=yes]'); await page.check('#xw [name=xw-ck][value=appinfo]'); await page.fill('#xw [data-xw=ctext]', 'For <tools> & more');
    await page.click('#xw-next'); assert.ok((await page.textContent('#xw h3')).includes('Page 2 of 4'));
    await page.fill('#xw [data-xwns] >> nth=0 >> [data-p]', 'ext'); await page.fill('#xw [data-xwns] >> nth=0 >> [data-u]', 'urn:ext'); await page.fill('#xw [data-xw=tns]', 'urn:shop'); await page.selectOption('#xw [data-xw=ef]', 'qualified');
    await page.click('#xw-next'); await page.check('#xw [data-xw=nillable]'); await page.uncheck('#xw [data-xw=docs]'); await page.check('#xw [name=xw-comp][value=choice]');
    await page.click('#xw-next'); await page.uncheck('#xw [data-xwe=ol]');
    await page.click('#xw-prev-btn'); const prev = await page.inputValue('#xw-prev');
    assert.ok(prev.includes('encoding="ISO-8859-1" standalone="yes"') && prev.includes('<xs:appinfo>For &lt;tools&gt; &amp; more</xs:appinfo>') && prev.includes('targetNamespace="urn:shop"') && prev.includes('<xs:choice>') && !prev.includes('Order_Line') && !prev.includes('Buyers'), prev);
    await page.click('#xw-closeprev'); assert.ok(!(await page.isVisible('#xw-prev')), 'Close returns to the wizard');
    await page.click('#xw-back'); await page.click('#xw-back'); assert.strictEqual(await page.inputValue('#xw [data-xw=tns]'), 'urn:shop', 'Back keeps what was typed');
    await page.click('#xw-next'); await page.click('#xw-next');
    await page.click('#xw-finish'); await until(page, () => /Saved s\.xsd/.test(document.getElementById('toast').textContent));
    const xsd = fs.readFileSync(f, 'utf8'); assert.ok(xsd.startsWith('<?xml version="1.0" encoding="ISO-8859-1" standalone="yes"?>') && xsd.includes('xmlns:ext="urn:ext"') && xsd.includes('nillable="true"'));
    if (xmllint) assert.strictEqual(cp.spawnSync('xmllint', ['--noout', f]).status, 0, 'well-formed');
    // a hostile namespace is refused with a message, and no file is written
    fs.unlinkSync(f); await cmd(page, 'exportXsd'); await page.click('#xw-next'); await page.fill('#xw [data-xwns] >> nth=0 >> [data-p]', 'a b'); await page.fill('#xw [data-xwns] >> nth=0 >> [data-u]', 'urn:x'); await page.click('#xw-finish');
    await until(page, () => /namespace prefix/.test(document.querySelector('#xw p.chk-error').textContent)); assert.ok(!fs.existsSync(f), 'nothing written'); assert.ok(await page.evaluate(() => document.getElementById('xw').open), 'the wizard stays open');
    await page.click('#xw-cancel'); assert.deepStrictEqual(errs, []); await close(app);
  });

  test('tools4: Export Image: types, quality, content, size; every file is a real image', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await loadModel(page, smallModel()); await page.evaluate(() => { sel = null; multi.clear(); fit(); draw(); }); const out = tmp();
    const run = async (name, setup) => { const f = path.join(out, name); await stub(app, 'showSaveDialog', { canceled: false, filePath: f }); await page.evaluate(() => CMDS.exportImage()); await until(page, () => document.getElementById('ei').open); await setup(); await page.click('#ei-ok'); await until(page, () => !document.getElementById('ei').open || document.querySelector('#ei p.chk-error').textContent, undefined, 15000); return f; };
    const sizeOf = async () => page.evaluate(() => { const b = DG.bounds(ctx()); return [Math.round(b.x1 - b.x0 + 48), Math.round(b.y1 - b.y0 + 48)]; });
    // defaults: JPEG, 90, nothing ticked, Actual Size
    await page.evaluate(() => CMDS.exportImage()); await until(page, () => document.getElementById('ei').open);
    assert.strictEqual(await page.inputValue('#ei [data-ei=type]'), 'jpg'); assert.strictEqual(await page.inputValue('#ei [data-ei=quality]'), '90'); assert.strictEqual(await page.isChecked('#ei [data-ei=visible]'), false);
    assert.ok(await page.isDisabled('#ei [data-ei=selected]'), 'Selected Objects Only is off with nothing selected'); assert.strictEqual(await page.isChecked('#ei [name=ei-mode][value=actual]'), true);
    assert.ok(await page.isDisabled('#ei [data-ei=w]') && await page.isDisabled('#ei [data-ei=aspect]'), 'Width, Height and Preserve Aspect Ratio are for Custom');
    assert.deepStrictEqual(await page.locator('#ei [data-ei=type] option').allTextContents(), ['GIF Image (*.gif)', 'JPEG Image (*.jpg)', 'PNG Image (*.png)', 'Windows Bitmap (*.bmp)', 'SVG Drawing (*.svg)'], 'no EMF; JPEG stays the default'); assert.strictEqual(await page.textContent('#ei h3'), 'Save As Image');
    await page.click('#ei-cancel');
    const [W, H] = await sizeOf();
    const jpg = await run('a.jpg', async () => { await page.fill('#ei [data-ei=quality]', '20'); }); let b = fs.readFileSync(jpg); assert.deepStrictEqual([...b.subarray(0, 3)], [0xff, 0xd8, 0xff], 'JPEG'); const small = b.length;
    const jpg2 = await run('b.jpg', async () => { await page.fill('#ei [data-ei=quality]', '100'); }); assert.ok(fs.statSync(jpg2).size > small, 'a higher quality is a larger file: ' + small + ' < ' + fs.statSync(jpg2).size);
    const png = await run('a.png', async () => { await page.selectOption('#ei [data-ei=type]', 'png'); assert.ok(await page.isDisabled('#ei [data-ei=quality]'), 'quality is for JPEG'); }); b = fs.readFileSync(png); assert.deepStrictEqual([b.readUInt32BE(16), b.readUInt32BE(20)], [W, H], 'Actual Size');
    const gif = await run('a.gif', async () => { await page.selectOption('#ei [data-ei=type]', 'gif'); }); b = fs.readFileSync(gif); assert.strictEqual(b.subarray(0, 6).toString(), 'GIF89a'); assert.deepStrictEqual([b.readUInt16LE(6), b.readUInt16LE(8)], [W, H]); assert.strictEqual(b[b.length - 1], 0x3b);
    const bmp = await run('a.bmp', async () => { await page.selectOption('#ei [data-ei=type]', 'bmp'); }); b = fs.readFileSync(bmp); assert.strictEqual(b.subarray(0, 2).toString(), 'BM'); assert.deepStrictEqual([b.readInt32LE(18), b.readInt32LE(22)], [W, H]); assert.strictEqual(b.readUInt32LE(2), b.length);
    assert.ok(b.subarray(54).some(x => x !== 255), 'the bitmap has drawing on it'); 
    // Custom: width leads with Preserve Aspect Ratio, both free without it
    const cu = await run('c.png', async () => { await page.selectOption('#ei [data-ei=type]', 'png'); await page.check('#ei [name=ei-mode][value=custom]'); await page.fill('#ei [data-ei=w]', '300'); await page.dispatchEvent('#ei [data-ei=w]', 'change'); assert.strictEqual(await page.inputValue('#ei [data-ei=h]'), String(Math.round(300 * H / W)), 'Height follows Width'); }); b = fs.readFileSync(cu); assert.deepStrictEqual([b.readUInt32BE(16), b.readUInt32BE(20)], [300, Math.round(300 * H / W)]);
    const cf = await run('d.png', async () => { await page.selectOption('#ei [data-ei=type]', 'png'); await page.check('#ei [name=ei-mode][value=custom]'); await page.uncheck('#ei [data-ei=aspect]'); await page.fill('#ei [data-ei=w]', '120'); await page.fill('#ei [data-ei=h]', '90'); await page.dispatchEvent('#ei [data-ei=h]', 'change'); }); b = fs.readFileSync(cf); assert.deepStrictEqual([b.readUInt32BE(16), b.readUInt32BE(20)], [120, 90]);
    const bad = await run('e.png', async () => { await page.selectOption('#ei [data-ei=type]', 'png'); await page.check('#ei [name=ei-mode][value=custom]'); await page.uncheck('#ei [data-ei=aspect]'); await page.fill('#ei [data-ei=w]', '0'); });
    assert.ok(/positive/.test(await page.textContent('#ei p.chk-error')) && !fs.existsSync(bad), 'a size of 0 is refused'); await page.click('#ei-cancel');
    // Selected Objects Only: only the selected entity is drawn (an SVG shows names)
    await page.evaluate(() => { sel = M.e[0].id; multi.clear(); }); const one = await run('one.svg', async () => { await page.selectOption('#ei [data-ei=type]', 'svg'); await page.check('#ei [data-ei=selected]'); });
    let svg = fs.readFileSync(one, 'utf8'); assert.ok(svg.includes('Customer') && !svg.includes('Order Line'), 'only the selected entity'); assert.ok(!/<script|onload=/i.test(svg));
    await page.evaluate(() => { sel = null; multi.clear(); });
    const vis = await run('v.svg', async () => { await page.selectOption('#ei [data-ei=type]', 'svg'); await page.check('#ei [data-ei=visible]'); }); svg = fs.readFileSync(vis, 'utf8');
    const vb = /viewBox="([-\d.e]+) ([-\d.e]+) ([\d.e]+) ([\d.e]+)"/.exec(svg), cvw = await page.evaluate(() => [document.getElementById('cv').clientWidth / V.s, document.getElementById('cv').clientHeight / V.s]);
    assert.ok(Math.abs(+vb[3] - cvw[0]) < 1 && Math.abs(+vb[4] - cvw[1]) < 1, 'Visible Window Only: the picture is the window: ' + vb.slice(1) + ' vs ' + cvw);
    assert.ok(/^<svg[^>]*width="\d+" height="\d+"/.test(svg));
    assert.deepStrictEqual(errs.filter(e => !/NaN NaN/.test(e)), []); await close(app);
  });

  test('tools4: Find and Replace Names: search, replace, apply, scopes, create submodel, report', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const M = smallModel(); M.e[0].n = 'Cust<b>omer'; M.e[1].n = 'Customer Order'; M.domains = [{ id: 'dm', n: 'Customer Id', t: 'INTEGER' }]; await loadModel(page, M);
    await cmd(page, 'universalNaming'); await until(page, () => document.getElementById('unu').open);
    assert.ok(await page.isDisabled('#un-search') && await page.isDisabled('#un-replace') && await page.isDisabled('#un-apply'), 'nothing to search for yet');
    assert.ok(await page.isChecked('#unu [data-un=ic]') && await page.isChecked('#unu [data-un=ww]') && await page.isChecked('#unu [name=un-range][value=prompted]'), 'Ignore Case, Whole Word and Prompted are the defaults');
    await page.fill('#unu [data-un=find]', 'customer'); await page.fill('#unu [data-un=rep]', 'Client'); await page.click('#un-search');
    let rows = await page.locator('#unu .g4-res li.leaf').allTextContents(); assert.ok(rows.length >= 3 && rows.some(r => r.includes('Customer Order')) && rows.some(r => r.includes('Domain')), rows.join('|'));
    assert.ok(await page.isDisabled('#un-apply'), 'Search does not enable Apply: only Replace shows what would change'); assert.strictEqual(await page.evaluate(() => M.e[1].n), 'Customer Order', 'search changes nothing');
    await page.click('#un-replace'); assert.ok((await page.textContent('#unu .g4-res')).includes('Client Order'), 'the plan shows the result'); assert.strictEqual(await page.evaluate(() => M.e[1].n), 'Customer Order', 'Replace changes nothing until Apply');
    // Prompted: untick the domain row, Apply
    await page.uncheck('#unu [data-un-row^="domain:"]'); await page.click('#un-apply'); await until(page, () => M.e[1].n === 'Client Order');
    assert.strictEqual(await page.evaluate(() => M.domains[0].n), 'Customer Id', 'a row that was unticked stays'); assert.strictEqual(await page.evaluate(() => M.e[0].n), 'Cust<b>omer', 'no whole word here');
    await page.click('#un-close'); await cmd(page, 'undo'); assert.strictEqual(await page.evaluate(() => M.e[1].n), 'Customer Order', 'Apply is one undo step'); await cmd(page, 'universalNaming');
    // Object Scope: only attributes; Model Scope
    await page.click('#unu [data-un-tab=object]'); await page.click('#unu [data-un-mv="k:none"]'); await page.selectOption('#unu [data-un-list=ka]', { label: 'Attribute' }); await page.click('#unu [data-un-mv="k:add"]');
    assert.deepStrictEqual(await page.locator('#unu [data-un-list=ks] option').allTextContents(), ['Attribute']); await page.click('#unu [data-un-tab=results]'); await page.fill('#unu [data-un=find]', 'status'); await page.click('#un-search');
    rows = await page.locator('#unu .g4-res li.leaf').allTextContents(); assert.strictEqual(rows.length, 3, 'Status of the three entities: ' + rows.join('|'));
    assert.ok((await page.locator('#unu .g4-res').innerText()).match(/Logical\s+Entity : [^\n]+\s+Attribute : Status\s+Attribute Name : Status/), 'the results are a tree, Logical > Entity : x > Attribute : y > Attribute Name : y');
    await page.click('#unu [data-un-tab=object]'); await page.click('#unu [data-un-mv="k:all"]'); await page.click('#unu [data-un-mv="u:none"]'); await page.click('#unu [data-un-tab=results]'); await page.click('#un-search');
    assert.strictEqual(await page.locator('#unu .g4-res li.leaf').count(), 0, 'no string usage chosen: no results'); assert.ok((await page.textContent('#unu .g4-res')).includes('No results'));
    await page.click('#unu [data-un-tab=object]'); await page.click('#unu [data-un-mv="u:all"]');
    // Global: every row ticked and fixed. A replacement that breaks a naming rule (a repeated entity name) is refused whole; a good one is made everywhere
    await page.click('#unu [data-un-tab=results]'); await page.check('#unu [name=un-range][value=global]'); await page.fill('#unu [data-un=find]', 'Customer Order'); await page.fill('#unu [data-un=rep]', 'Order Line'); await page.click('#un-replace');
    assert.ok(await page.isDisabled('#unu [data-un-row]'), 'Global: the rows cannot be unticked'); await page.click('#un-apply');
    await until(page, () => /Nothing was changed/.test(document.querySelector('#unu p.chk-error').textContent)); assert.ok(/already has this name/.test(await page.textContent('#unu p.chk-error')), await page.textContent('#unu p.chk-error'));
    assert.strictEqual(await page.evaluate(() => M.e.map(e => e.n).join('|')), 'Cust<b>omer|Customer Order|Order Line', 'refused: the model is as it was');
    await page.fill('#unu [data-un=rep]', ''); await page.click('#un-replace'); await page.click('#un-apply'); await until(page, () => /no name/.test(document.querySelector('#unu p.chk-error').textContent)); assert.strictEqual(await page.evaluate(() => M.e[1].n), 'Customer Order', 'an empty name is refused');
    await page.fill('#unu [data-un=find]', 'Customer'); await page.fill('#unu [data-un=rep]', 'Client'); await page.click('#un-replace'); await page.click('#un-apply'); await until(page, () => M.e[1].n === 'Client Order');
    assert.strictEqual(await page.evaluate(() => M.domains[0].n), 'Client Id', 'everywhere'); assert.ok(await page.evaluate(() => M.e[0].d.includes('a Client pays')), 'including descriptions');
    // Create Submodel + Report
    await page.fill('#unu [data-un=find]', 'status'); await page.check('#unu [name=un-range][value=prompted]'); await page.click('#un-search'); await page.click('#un-sub'); await until(page, () => document.getElementById('ask').open);
    await page.fill('#ask [data-ask=n]', 'Statuses'); await page.click('#ask-ok'); await until(page, () => (M.diagrams || []).some(d => d.n === 'Statuses'));
    assert.deepStrictEqual(await page.evaluate(() => M.diagrams.find(d => d.n === 'Statuses').objs.length), 3, 'a submodel of the entities behind the results');
    const rep = path.join(tmp(), 'r.html'); await stub(app, 'showSaveDialog', { canceled: false, filePath: rep }); await page.fill('#unu [data-un=find]', 'Cust<b'); await page.uncheck('#unu [data-un=ww]'); await page.click('#un-search'); await page.click('#un-report'); await until(page, () => true); await new Promise(r => setTimeout(r, 400));
    const html = fs.readFileSync(rep, 'utf8'); assert.ok(html.includes('Cust&#60;b&#62;omer') && !html.includes('Cust<b>omer'), 'the report escapes names');
    await page.click('#un-close'); assert.deepStrictEqual(errs.filter(e => !/NaN NaN/.test(e)), []); await close(app);
  });

  test('tools4: Reverse Engineer wizard: Next reads, Include and object lists choose what comes in, inference and layout, summary, Finish; Back; Import still takes everything', async () => {
    const SQL = `CREATE TABLE customer (cust_id INTEGER PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE cust_order (ord_id INTEGER PRIMARY KEY, cust_id INTEGER, total NUMERIC);
CREATE TABLE audit_log (id INTEGER PRIMARY KEY, what TEXT);
CREATE VIEW v_orders AS SELECT o.ord_id, c.name FROM cust_order o JOIN customer c ON c.cust_id = o.cust_id;`;
    const SQLJS = await require('sql.js')(), d = new SQLJS.Database(); d.exec(SQL); const f = path.join(tmp(), 'src.db'); fs.writeFileSync(f, Buffer.from(d.export()));
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await stub(app, 'showMessageBox', { response: 0 });
    await cmd(page, 'import'); await page.selectOption('#imp-kind', 'sqlite'); assert.ok(await page.isVisible('#imp-next'), 'page 1 has Next');
    await page.click('#imp-next'); await until(page, () => { const d = document.getElementById('rv'); return d && d.open; });
    assert.strictEqual(await page.evaluate(() => M.e.length), 0, 'Next only reads: nothing is imported yet');
    assert.ok((await page.textContent('#rv h3')).includes('Page 2 of 5')); assert.ok(await page.isDisabled('#rv-finish'), 'Finish waits until objects can be chosen (page 2)');
    assert.strictEqual(await page.inputValue('#rv input[readonly] >> nth=0'), 'src.db'); assert.strictEqual(await page.isChecked('#rv [data-rvinc=tables]'), true); assert.strictEqual(await page.isChecked('#rv [data-rvinc=views]'), false, 'only the tables to start with');
    await page.click('#rv-next'); assert.ok((await page.textContent('#rv h3')).includes('Page 3 of 5'));
    assert.deepStrictEqual(await page.locator('#rv [data-rvlist=s] option').allTextContents(), ['audit_log', 'cust_order', 'customer'], 'by default every object is selected'); assert.deepStrictEqual(await page.locator('#rv [data-rvtab]').allTextContents(), ['Tables']);
    await page.selectOption('#rv [data-rvlist=s]', 'audit_log'); await page.click('#rv [data-rvmv=rm]'); assert.deepStrictEqual(await page.locator('#rv [data-rvlist=a] option').allTextContents(), ['audit_log']);
    await page.click('#rv-back'); await page.check('#rv [data-rvinc=views]'); await page.click('#rv-next'); assert.deepStrictEqual(await page.locator('#rv [data-rvtab]').allTextContents(), ['Tables', 'Views']);
    await page.click('#rv [data-rvtab=views]'); await page.click('#rv [data-rvmv=none]'); assert.strictEqual(await page.locator('#rv [data-rvlist=s] option').count(), 0);
    await page.click('#rv-next'); assert.ok((await page.textContent('#rv h3')).includes('Page 4 of 5')); assert.ok(await page.isChecked('#rv [data-rv=deps]')); assert.ok(await page.isChecked('#rv [name=rv-lay][value=hierarchical]'));
    await page.check('#rv [data-rv=fkName]'); await page.check('#rv [data-rv=dom]'); await page.check('#rv [name=rv-lay][value=circular]');
    await page.click('#rv-next'); assert.ok((await page.textContent('#rv h3')).includes('Page 5 of 5')); assert.ok(await page.isDisabled('#rv-next'));
    let rows = await page.locator('#rv .g4-res tr:not(:first-child)').allTextContents(); assert.deepStrictEqual(rows.map(r => r.replace(/^Table|^View/, m => m + ' ')), ['Table cust_order', 'Table customer'], rows.join('|'));
    await page.selectOption('#rv [data-rv=filter]', 'views'); assert.ok((await page.textContent('#rv .g4-res')).includes('Nothing is selected')); await page.selectOption('#rv [data-rv=filter]', 'all');
    await page.click('#rv-finish'); await until(page, () => M.e.length === 2);
    const st = await page.evaluate(() => ({ names: M.e.map(e => e.n).sort(), views: M.views.length, rels: M.r.length, doms: (M.domains || []).length, style: (M.lay || {}).style, open: document.getElementById('rv').open }));
    assert.deepStrictEqual(st.names, ['cust_order', 'customer']); assert.strictEqual(st.views, 0, 'the view was deselected'); assert.strictEqual(st.rels, 1, 'cust_id inferred from names'); assert.ok(st.doms > 0, 'domains inferred'); assert.strictEqual(st.style, 'circular', 'the chosen initial layout'); assert.strictEqual(st.open, false);
    // a chosen view brings the tables it reads (View Dependencies on), and not with it switched off
    await cmd(page, 'import'); await page.selectOption('#imp-kind', 'sqlite'); await page.click('#imp-next'); await until(page, () => { const d = document.getElementById('rv'); return d && d.open; });
    await page.uncheck('#rv [data-rvinc=tables]'); await page.check('#rv [data-rvinc=views]'); await page.click('#rv-next'); await page.click('#rv-next'); await page.click('#rv-next');
    rows = await page.locator('#rv .g4-res tr:not(:first-child)').allTextContents(); assert.strictEqual(rows.length, 3, 'v_orders and the two tables it reads: ' + rows.join('|')); assert.ok((await page.textContent('#rv')).includes('because a selected view reads them'));
    await page.click('#rv-back'); await page.uncheck('#rv [data-rv=deps]'); await page.click('#rv-next'); assert.strictEqual(await page.locator('#rv .g4-res tr:not(:first-child)').count(), 1, 'without View Dependencies only the view');
    await page.click('#rv-back'); await page.click('#rv-back'); await page.click('#rv-back'); await page.click('#rv-back'); assert.ok(await page.evaluate(() => document.getElementById('imp').open && !document.getElementById('rv').open), 'Back from page 2 is page 1');
    await page.click('#imp-cancel');
    // Import on page 1 is the old one-step import: tables and views
    await cmd(page, 'import'); await page.selectOption('#imp-kind', 'sqlite'); await page.click('#imp-go'); await until(page, () => M.e.length === 3 && M.views.length === 1);
    // Cancel on a later page leaves the model alone
    await cmd(page, 'import'); await page.selectOption('#imp-kind', 'sqlite'); await page.click('#imp-next'); await until(page, () => { const d = document.getElementById('rv'); return d && d.open; }); await page.click('#rv-cancel');
    assert.strictEqual(await page.evaluate(() => M.e.length), 3); assert.deepStrictEqual(errs, []); await close(app);
  });
};
