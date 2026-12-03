// Browser tests: Quick Launch in Compare, Naming Standards, XML Schema and Reverse Engineer (Generate Database and Generate Physical Model: gendb-capacity.js, physical-wizard.js).
// Two storage modes, Go! to the results, objects missing are dropped silently, a missing target model shows a modal; no secrets.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, until, cmd, toast } = require('../helpers');
const { sample } = require('../fixtures');
const done = async (page, app, errs) => { assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
const setup = async page => { await page.evaluate(m => { load(m, null, true); addPhysical(M, 'Second'); syncPhysical(M); commit(); }, sample()); await page.selectOption('#viewmode', 'physical'); };
const openCmp = async page => { await cmd(page, 'compare'); await until(page, () => document.getElementById('cw').open); await page.check('#cw-body input[value=thisfile]'); };
const next = async page => { await page.click('#cw-next'); await new Promise(r => setTimeout(r, 150)); };
const nameDlg = async (page, name) => { await until(page, () => document.getElementById('qln').open); await page.fill('#qln-name', name); await page.click('#qln-ok'); await until(page, () => !document.getElementById('qln').open); };

module.exports = test => {
  test('ql-compare: Save on the objects page keeps the settings in the diagram; Go! on page 1 applies them and jumps to the results; objects missing now are dropped silently', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page); await openCmp(page); assert.ok(await page.isDisabled('#cw-body [data-ql=go]'), 'Go! waits for a setting'); assert.strictEqual(await page.isChecked('#cw-body [data-ql=mode][value="1"]'), true, 'Settings and Objects is the default here');
    await next(page); await page.locator('#cw-body input[name=cw-model]').first().check(); await next(page); await page.click('[data-ctab=general]'); await page.check('[data-g=ignoreCase]'); await page.click('[data-ctab=tables]'); await next(page);
    await page.uncheck('#cw-body [data-pick=curSel][data-n="Product"]'); assert.ok((await page.textContent('#cw-body')).includes('Wizard Quick Launch Options'));
    await page.click('#cw-body [data-ql=save]'); await nameDlg(page, 'cmp1');
    const q = await page.evaluate(() => M.ql.compare[0]); assert.strictEqual(q.n, 'CMP1'); assert.deepStrictEqual([q.s.target.kind, q.s.model, q.s.general.ignoreCase], ['thisfile', 'Second', true]); assert.ok(!q.o.cur.includes('Product') && q.o.cur.includes('Customer'), 'the unticked table is not kept');
    assert.ok(!JSON.stringify(q).match(/password/i), 'no secret'); await page.click('#cw-cancel');
    // a name that is gone from the model, a table that is gone: both silent; Go! runs to the results
    await page.evaluate(() => { M.ql.compare[0].o.cur.push('Ghost'); }); await openCmp(page); await page.selectOption('#cw-body [data-ql=sel]', 'CMP1'); await page.click('#cw-body [data-ql=go]');
    await until(page, () => cw.page === 'results'); assert.deepStrictEqual(await page.evaluate(() => [cw.general.ignoreCase, cw.models[cw.modelPick].n, cw.curSel.has('Product'), cw.curSel.has('Customer'), cw.curSel.has('Ghost')]), [true, 'Second', false, true, false], 'settings and objects applied; Ghost dropped without a message');
    assert.strictEqual(await page.textContent('#cw-err'), '', 'no message'); await page.click('#cw-cancel');
    // Settings Only: the objects stay as they start
    await openCmp(page); await page.selectOption('#cw-body [data-ql=sel]', 'CMP1'); await page.check('#cw-body [data-ql=mode][value="0"]'); await page.click('#cw-body [data-ql=go]'); await until(page, () => cw.page === 'results'); assert.strictEqual(await page.evaluate(() => cw.curSel.has('Product')), true, 'every table as at the start'); await page.click('#cw-cancel');
    await done(page, app, errs);
  });

  test('ql-compare: a target model the file names that this model lacks shows a modal, discards the object part and stays on page 1', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page); await page.evaluate(() => { M.ql = { compare: [{ n: 'GONE', s: { level: 'physical', target: { kind: 'thisfile' }, model: 'GoneModel' }, o: { cur: ['Customer'] } }] }; });
    await openCmp(page); await page.selectOption('#cw-body [data-ql=sel]', 'GONE'); await page.click('#cw-body [data-ql=go]'); await until(page, () => document.getElementById('qlm').open);
    assert.strictEqual(await page.textContent('#qlm-text'), 'The target model saved in the Quick Launch file is not in this wizard, so its object selection is not used.'); await page.click('#qlm-ok');
    assert.strictEqual(await page.evaluate(() => cw.page), 'target', 'the wizard stays on page 1'); assert.strictEqual(await page.evaluate(() => cw.ql), null, 'the object part is not used'); await page.click('#cw-cancel');
    await done(page, app, errs);
  });

  test('ql-compare: ticked, Save As writes a .cmo file of our JSON (no password, no path) and Load File... + Go! reads it; other files and hostile ones are refused', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page); await openCmp(page); await next(page); await page.locator('#cw-body input[name=cw-model]').first().check(); await next(page); await next(page);
    await page.check('#cw-body [data-ql=use]'); assert.strictEqual(await page.locator('#cw-body [data-ql=sel], #cw-body [data-ql=rename], #cw-body [data-ql=delete]').count(), 0, 'no combo, Rename or Delete in the file mode');
    await page.evaluate(() => { cw.scriptPath = '/home/leak/dir/out.sql'; cw.scriptDir = '/home/leak/dir'; });
    const f = path.join(tmp(), 'c.cmo'), h = await page.evaluate(() => hi); await stub(app, 'showSaveDialog', { canceled: false, filePath: f }); await page.click('#cw-body [data-ql=save]'); await until(page, () => /Saved the Quick Launch file c\.cmo/.test(document.getElementById('toast').textContent));
    const j = JSON.parse(fs.readFileSync(f, 'utf8')); assert.deepStrictEqual([j.format, j.wizard, j.settings.model], ['archos-datalabs-quick-launch', 'compare', 'Second']); assert.ok(!/password|<\?xml/i.test(fs.readFileSync(f, 'utf8')), 'no secret, not XML'); assert.ok(!/leak|scriptPath|\/home/.test(fs.readFileSync(f, 'utf8')), 'no path in the file'); assert.strictEqual(await page.evaluate(() => hi), h, 'nothing was written into the model'); assert.ok(!(await page.evaluate(() => 'ql' in M)));
    await page.click('#cw-cancel'); await openCmp(page); await page.check('#cw-body [data-ql=use]'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await page.click('#cw-body [data-ql=load]'); await until(page, () => document.querySelector('#cw-body [data-ql=path]').value.endsWith('c.cmo'));
    await page.click('#cw-body [data-ql=go]'); await until(page, () => cw.page === 'results'); await page.click('#cw-cancel');
    const evil = path.join(tmp(), 'evil.cmo'), target = path.join(tmp(), 'must-not-exist.sql'); fs.writeFileSync(evil, JSON.stringify({ ...j, settings: { ...j.settings, scriptPath: target, scriptDir: path.dirname(target), extra: 1 } }));
    await openCmp(page); await page.check('#cw-body [data-ql=use]'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [evil] }); await page.click('#cw-body [data-ql=load]'); await until(page, () => document.querySelector('#cw-body [data-ql=path]').value.endsWith('evil.cmo')); await page.click('#cw-body [data-ql=go]'); await until(page, () => cw.page === 'results');
    assert.deepStrictEqual(await page.evaluate(() => [cw.scriptPath === undefined, 'extra' in cw]), [true, false], 'scriptPath and the extra key are ignored'); assert.ok(!fs.existsSync(target), 'nothing was written outside the chosen folder'); await page.click('#cw-cancel');
    for (const [text, re] of [[JSON.stringify({ ...j, wizard: 'naming' }), /another wizard/], [JSON.stringify({ ...j, version: 9 }), /version 9/], ['{"format":"archos-datalabs-quick-launch","version":1,"wizard":"compare","settings":{"x":{"__proto__":1}}}', /field name/], ['<?xml version="1.0"?><CompareMergeWizard/>', /not valid JSON/]]) {
      const g = path.join(tmp(), 'bad.cmo'); fs.writeFileSync(g, text); await openCmp(page); await page.check('#cw-body [data-ql=use]'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [g] }); await page.click('#cw-body [data-ql=load]');
      await until(page, () => document.getElementById('cw-err').textContent.length > 0); assert.ok(re.test(await page.textContent('#cw-err')), await page.textContent('#cw-err')); assert.ok(await page.isDisabled('#cw-body [data-ql=go]')); await page.click('#cw-cancel');
    }
    await done(page, app, errs);
  });

  test('ql-naming: Apply Naming Convention has Load / Save; Save keeps the template, direction and ticks in the diagram on OK; Load + Go! applies them to the Output tab; a missing table is dropped silently; a file (.nso)', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await page.evaluate(() => { M.nsts = [NSTD.newTemplate({ id: 'nt', n: 'Std', abbr: [{ l: 'Customer', p: 'CUST', pri: 'primary' }] })]; M.e.push({ id: 'ec', n: 'Customer', x: 0, y: 0, a: [{ id: 'a1', n: 'Customer Id', t: 'CHAR(10)', pk: true }, { id: 'a2', n: 'Cust', t: 'CHAR(5)' }] }, { id: 'eo', n: 'Other', x: 200, y: 0, a: [{ id: 'b1', n: 'Other Id', t: 'CHAR(10)', pk: true }] }); commit(); });
    const openNsu = async () => { await page.evaluate(() => CMDS.nstUtility()); await until(page, () => document.getElementById('dd').open); };
    await openNsu(); assert.ok((await page.textContent('#dd')).includes('Quick Launch') && await page.isChecked('#dd [data-nsq=load]'), 'a Quick Launch box with Load and Save'); assert.ok(await page.isDisabled('#dd [data-ql=go]'));
    await page.selectOption('#dd [data-nsu=tpl]', 'nt'); await page.click('#dd [data-nsu="src:logical"]'); await page.click('#dd [data-nsu="dst:physical"]'); await page.click('#dd [data-dt=Output]'); for (const k of ['Entity:ec', 'Attribute:a1', 'Attribute:a2']) await page.click(`#dd [data-nsu="tick:${k}"]`); await page.click('#dd [data-dt=Options]'); // (ticking an entity ticks only that entity)
    await page.click('#dd [data-nsq=save]'); assert.strictEqual(await page.locator('#dd [data-ql=rename]').count(), 1); await page.click('#dd [data-ql=save]'); await nameDlg(page, 'nso1'); await page.click('#dd-ok'); await until(page, () => !document.getElementById('dd').open);
    const q = await page.evaluate(() => M.ql.naming[0]); assert.deepStrictEqual([q.n, q.s, q.o], ['NSO1', { template: 'Std', source: 'logical', target: 'physical' }, { e: ['Customer'], a: [['Customer', 'Customer Id'], ['Customer', 'Cust']] }]);
    await page.evaluate(() => { M.ql.naming[0].o.e.push('Ghost'); M.ql.naming[0].o.a.push(['Ghost', 'GhostCol'], ['Customer', 'NoSuchCol']); });
    await openNsu(); await page.selectOption('#dd [data-ql=sel]', 'NSO1'); await page.click('#dd [data-ql=go]'); await until(page, () => document.querySelector('#dd [data-nsu^="tick:"]'));
    assert.deepStrictEqual(await page.locator('#dd [data-nsu^="tick:"]').evaluateAll(l => l.map(i => [i.dataset.nsu, i.checked])), [['tick:Entity:ec', true], ['tick:Attribute:a1', true], ['tick:Attribute:a2', true], ['tick:Key:ec#pk', true], ['tick:Entity:eo', false], ['tick:Attribute:b1', false], ['tick:Key:eo#pk', false], ['tick:Folder:Views', false], ['tick:Folder:Relationships', false]], 'the saved ticks (a key row follows its entity), the unknown names dropped without a message');
    await page.click('#dd [data-dt=Options]'); assert.strictEqual(await page.inputValue('#dd [data-nsu=tpl]'), 'nt'); await page.click('#dd [data-nsq=save]'); await page.check('#dd [data-ql=use]');
    const f = path.join(tmp(), 'n.nso'); await stub(app, 'showSaveDialog', { canceled: false, filePath: f }); await page.click('#dd [data-ql=save]'); await until(page, () => /Saved the Quick Launch file n\.nso/.test(document.getElementById('toast').textContent));
    const j = JSON.parse(fs.readFileSync(f, 'utf8')); assert.deepStrictEqual([j.wizard, j.settings.template, j.objects.e], ['naming', 'Std', ['Customer']]); assert.ok(!/\/|\\|password/i.test(JSON.stringify(j.settings)), 'no path or secret');
    await stub(app, 'showMessageBox', { response: 0 }); await page.click('#dd-cancel'); await until(page, () => !document.getElementById('dd').open);
    await done(page, app, errs);
  });

  test('ql-xsd: the XML Schema wizard has the Quick Launch on page 1 and Save on the last page (diagram or .xqo file); Go! applies the options and the entities and jumps to the last page', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await page.evaluate(m => { load(m, null, true); commit(); }, sample()); await page.evaluate(() => CMDS.exportXsd()); await until(page, () => document.getElementById('xw').open);
    assert.ok((await page.textContent('#xw')).includes('Quick Launch') && await page.isDisabled('#xw [data-ql=go]'));
    await page.fill('#xw [data-xw=encoding]', 'ISO-8859-1'); await page.click('#xw-next'); await page.click('#xw-next'); await page.uncheck('#xw [data-xw=pk]'); await page.click('#xw-next'); await page.uncheck('#xw [data-xwe]:first-of-type').catch(() => {});
    await page.locator('#xw [data-xwe]').first().uncheck(); assert.ok((await page.textContent('#xw')).includes('You can save these settings as a Quick Launch first'), 'the last page says so');
    await page.click('#xw [data-ql=save]'); await nameDlg(page, 'xs1'); const q = await page.evaluate(() => M.ql.xsd[0]); assert.deepStrictEqual([q.n, q.s.encoding, q.s.pk, q.o.ents.length], ['XS1', 'ISO-8859-1', false, (await page.evaluate(() => M.e.length)) - 1]);
    await page.click('#xw-cancel'); await page.evaluate(() => CMDS.exportXsd()); await until(page, () => document.getElementById('xw').open); await page.selectOption('#xw [data-ql=sel]', 'XS1'); await page.click('#xw [data-ql=go]');
    assert.ok((await page.textContent('#xw h3')).includes('Page 4 of 4'), 'Go! jumps to the last page'); assert.deepStrictEqual(await page.evaluate(() => [xw.o.encoding, xw.o.pk, xw.o.ents.size]), ['ISO-8859-1', false, (await page.evaluate(() => M.e.length)) - 1]);
    const f = path.join(tmp(), 'x.xqo'); await page.check('#xw [data-ql=use]'); await stub(app, 'showSaveDialog', { canceled: false, filePath: f }); await page.click('#xw [data-ql=save]'); await until(page, () => /x\.xqo/.test(document.getElementById('toast').textContent)); assert.strictEqual(JSON.parse(fs.readFileSync(f, 'utf8')).wizard, 'xsd');
    await page.click('#xw-cancel'); await done(page, app, errs);
  });

  test('ql-reverse: the Reverse Engineer wizard has only a path field, ... and Go!; Go! applies a file (the kinds, options and object names; unknown names dropped) and jumps to the summary', async () => {
    const SQLJS = await require('sql.js')(), d = new SQLJS.Database(); d.exec('CREATE TABLE customer (cust_id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE audit_log (id INTEGER PRIMARY KEY, what TEXT);'); const db = path.join(tmp(), 'src.db'); fs.writeFileSync(db, Buffer.from(d.export()));
    const { app, page } = await launch(tmp(), { panel: false }); page.setDefaultTimeout(8000); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await stub(app, 'showOpenDialog', { canceled: false, filePaths: [db] }); await stub(app, 'showMessageBox', { response: 0 }); await cmd(page, 'import'); await page.selectOption('#imp-kind', 'sqlite'); await page.click('#imp-next'); await until(page, () => { const x = document.getElementById('rv'); return x && x.open; });
    assert.deepStrictEqual(await page.locator('#rv [data-rvql]').evaluateAll(l => l.map(x => x.textContent || x.tagName)), ['INPUT', '...', 'Go!'], 'a path field, ... and Go!'); assert.ok(await page.isDisabled('#rv [data-rvql=go]'));
    const good = { format: 'archos-datalabs-quick-launch', version: 1, wizard: 'reverse', settings: { inc: { tables: true, views: false }, o: { pk: true, layout: 'hierarchical' }, scriptPath: '/etc/x' }, objects: { tables: ['customer', 'ghost'] } }, f = path.join(tmp(), 'r.rvo'); fs.writeFileSync(f, JSON.stringify(good));
    await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await page.click('#rv [data-rvql=pick]'); await until(page, () => document.querySelector('#rv [data-rvql=path]').value.endsWith('r.rvo')); await page.click('#rv [data-rvql=go]');
    assert.ok((await page.textContent('#rv h3')).includes('Page 5 of 5'), 'Go! jumps to the summary'); assert.deepStrictEqual(await page.locator('#rv .g4-res td').allTextContents(), ['Table', '', 'customer'], 'only the named table that exists');
    await page.click('#rv-back'); await page.click('#rv-back'); await page.click('#rv-back').catch(() => {});
    const bad = path.join(tmp(), 'b.rvo'); fs.writeFileSync(bad, JSON.stringify({ ...good, wizard: 'compare' })); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [bad] }); await page.evaluate(() => { rv.page = 2; rvRender(); }); await page.click('#rv [data-rvql=pick]'); await until(page, () => /another wizard/.test(document.querySelector('#rv p.chk-error').textContent)); assert.ok(await page.isDisabled('#rv [data-rvql=go]'));
    await page.click('#rv-cancel'); await done(page, app, errs);
  });
};
