// Browser tests for Help > Options: the 18 pages, OK / Cancel / validation, the user-level file, and what each wired option changes.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, until, cmd, editEntity } = require('../helpers');

const PAGES = ['Application', 'Logical', 'Physical', 'Name Handling', 'Display', 'Directories', 'Tools', 'Diagram', 'View', 'Schema Objects', 'Object Types', 'Object Names', 'Automation Options', 'Data Dictionary', 'Comments', 'Find Usages', 'ERX File Import', 'Undo'];
// every control, page by page: each text must be on its page
const LABELS = {
  Application: ['Maximize Application Window', 'Show Status Bar', 'Show Full Path In Title Bar', 'Preserve UI State', 'Active model', 'Model Level', 'Submodel level', 'Enable File Auto-Save', 'Interval', 'Auto-Save Attribute/Column Changes', 'Compare Names Only', 'Compare Names & Datatypes', 'Compare Originating Parents', 'Prompt to Resolve FK Columns', 'Display Warning', "Don't Display Warning", 'Disallow', 'New Model:', 'Reverse Engineer:', 'Logical Order', 'Physical Order', 'Logical and Physical Models', 'Logical Model Only', 'Colors & Fonts Settings...'],
  Logical: ['Max Entity Name Length', 'Preserve Case', 'Lower Case', 'Upper Case', 'Datatype', 'Width', 'Scale', 'Null', 'Background Color', 'Zoom Level', 'Manual Sequence', 'Automatic Sequence', 'Auto Rolename Prefix', 'FK Column Definition/Note', 'None', 'Partial', 'IDEF1X', 'IE (James Martin)', 'Filtered IE (No FKs)', "IE (Crow's Feet)"],
  Physical: ['Max Table Name Length', 'Ignore Maximum Length', 'Datatype', 'Width', 'Scale', 'Null', 'Apply cluster option', 'Default Database', 'Background Color', 'Auto Rolename Prefix', 'FK Column Definition/Note', "IE (Crow's Feet)"],
  'Name Handling': ['Logical Name Handling Options', 'Entity and Table', 'Attribute and Column', 'Complete Synchronization', 'Partial Synchronization', 'No Synchronization', 'Physical Name Handling Options', 'Table and Entity', 'Column and Attribute', 'Enable Logical Name Editing', 'Allow unification when editing names', 'Enable automatic name translation', 'Use entity/table naming convention for children'],
  Display: ['Shadow', 'Page Boundaries', 'Turn on Grid And Snap', 'Cardinality', 'Verb Phrases', 'Rolename Notation', 'Line Drawing', 'Roll Up Contained Objects', 'Display Mode', 'Attribute (Model Order)', 'Datatype', 'Domain', 'Null Option', 'Alternate Key', 'Owner', 'Inversion Entry', 'Attribute Bitmap', 'Parent Name', 'Schema Object', 'Export model and object background color', 'Use legacy image export'],
  Directories: ['Models', 'Database Scripts', 'Reports', 'Automation Scripts', 'Quick Launch', 'Datatype Mapping', 'RDF Export', 'Use last used directory as default directory'],
  Tools: ['SQL Client Path', 'Command-line SQL Path', 'Startup Directory', 'Import Bridge Options', 'Enable real-time logging in the Import Bridge'],
  Diagram: ['Help Options', 'Entity', 'Schema Object', 'Loiter Time', 'Background Color', 'Allow set data types dialog', 'Display Partial Layout Warning', 'Use Popout Attribute/Column Editor', 'Use Limited Submodel Editor', 'Enable Spell Check', 'Explorer Tree Font', 'Set Font'],
  View: ['Same background color for all views', 'Hide Invalid Bitmap', 'Reverse-Engineer/Import Invalid Views', 'Use "Create or Replace" or "Replace" for new Views when supported', "Don't look for missing derived table columns", 'Propagate nonkeys only', 'Propagate all columns', "Don't propagate any columns", 'Prompt', "Don't propagate", 'Attach prefix and/or suffix', 'Prefix', 'Suffix', 'Display SQL Validation Dialog', 'Alphabetical Order'],
  'Schema Objects': ['Show triggers', 'Parent Insert', 'Parent Update', 'Parent Delete', 'Child Insert', 'Child Update', 'Child Delete', 'Apply default (system) triggers to tables when relationships are created', 'Hide Invalid Schema Object Bitmap'],
  'Object Types': ['All Object Types', 'Validation Rules', 'Default Values', 'Default Table Stored Procedures', 'User-Defined Datatypes', 'Defined Stored Procedures'],
  'Object Names': ['Update Trigger', 'Insert Trigger', 'Delete Trigger', 'Insert Procedure', 'Update Procedure', 'Delete Procedure', 'Select Procedure', 'Prefix', 'Suffix'],
  'Automation Options': ['Create Handlers', 'Update Handlers', 'Delete Handlers'],
  'Data Dictionary': ['Show data dictionary name when displaying dictionary objects', 'Display as <dictionary_name>.<object_name>', 'Display as <object_name>.<dictionary_name>', 'Within Data Dictionary', 'Display warning message', "Don't display warning message", 'Disallow drag and drop', "Migrate domain custom property bindings during drag 'n' drop", 'Allow Updating', 'Disallow Updating', 'Allow updating on an attribute-by-attribute basis'],
  Comments: ['Show Comment Notifications'],
  'Find Usages': ['Edit Mapping', 'Switch To'],
  'ERX File Import': ['Import Views', 'Validate Views', 'Import Stored Procedures', 'Validate Stored Procedures', 'Column Order', 'Import Foreign Key Indexes', 'Use Logical Index Names when Physical Index Names are not defined'],
  Undo: ['Maximum number of undo', 'Select All', 'Deselect All'],
};
const UNDO17 = ['Creating Physical Model', 'Importing Physical Model', 'Deleting Physical Model', 'Creating Source Target Model', 'Importing Source Target Model', 'Updating Source Target Model', 'Deleting Source Target Model', 'Changing Diagram and Object Display Options', 'Changing Database Platform', 'Table Reshaping Operations', 'Merging Model', 'Sync Submodels changes', 'Automation Script Execution', 'Version Control Operations', 'Changing Layout Properties', 'Creating Data Lineage Data Flow', 'Deleting Data Lineage Data Flow'].map(t => 'Show Undo Warning For ' + t);
const close = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
const open = async page => { await cmd(page, 'options'); await until(page, () => document.getElementById('opt').open); };
const go = (page, id) => page.click(`#opt-nav [data-page=${id}]`);
const ok = async page => { await page.click('#opt-ok'); await until(page, () => !document.getElementById('opt').open); };
const stored = ud => JSON.parse(fs.readFileSync(path.join(ud, 'options.json'), 'utf8'));
const model = (n = 2) => ({ v: 2, target: 'postgres', views: [], r: [], e: Array.from({ length: n }, (_, i) => ({ id: 'e' + i, n: 'E' + i, x: 60 + i * 260, y: 60, a: [{ id: 'k' + i, n: 'Id', t: 'INTEGER', pk: true }] })) });
const load = (page, m) => page.evaluate(x => { load(x, null, true); }, m);

module.exports = test => {
  for (const [width, height] of [[1280, 800], [800, 600]]) test(`options Help is interactive over the modal at ${width}x${height}`, async () => {
    const { app, page } = await launch(tmp(), { panel: false });
    try {
      await app.evaluate(({ BrowserWindow }, [w, h]) => {
        const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setMinimumSize(w, h); win.setContentSize(w, h);
      }, [width, height]);
      await until(page, ([w, h]) => innerWidth === w && innerHeight === h, [width, height]);
      const before = await page.evaluate(() => api.optionsGet());
      await open(page); await go(page, 'undo');
      const field = page.locator('[data-k="undo.max"]'); await field.fill('23');
      for (const via of ['button', 'F1']) {
        if (via === 'button') await page.click('#opt-help'); else await field.press('F1');
        assert.equal(await page.locator('#hc-dialog[open]').count(), 1, `${via}: Help must be the active modal`);
        assert.match(await page.locator('#hc-body h3').textContent(), /Options: your settings/);
        await page.locator('#hc-back').press('Enter');
        assert.equal(await page.locator('#hc-q').evaluate(el => el === document.activeElement), true);
        await page.locator('#hc-q').fill('Options');
        await page.locator('#hc-body [data-hc=options]').press('Enter');
        assert.match(await page.locator('#hc-body h3').textContent(), /Options: your settings/);
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#hc-dialog[open]').count(), 0);
        assert.equal(await page.locator(via === 'button' ? '#opt-help' : '[data-k="undo.max"]').evaluate(el => el === document.activeElement), true);
        assert.equal(await field.inputValue(), '23');
      }
      await page.click('#opt-cancel');
      assert.deepEqual(await page.evaluate(() => api.optionsGet()), before);
      await page.keyboard.press('F1');
      await page.locator('#help #hc-q').waitFor();
      assert.equal(await page.locator('#hc-dialog[open]').count(), 0);
    } finally { await close(app); }
  });
  test('options1: Help > Options lists the 18 pages in a combo and a list, every control, and no enabled control does nothing', async () => {
    const { app, page } = await launch(tmp(), { panel: false, undoPrompts: true }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await open(page);
    assert.deepStrictEqual(await page.locator('#opt-cat option').allTextContents(), PAGES); assert.deepStrictEqual(await page.locator('#opt-nav button').allTextContents(), PAGES);
    assert.deepStrictEqual(await page.locator('#opt menu button').allTextContents(), ['OK', 'Cancel', 'Help']);
    for (const [i, name] of PAGES.entries()) {
      await page.selectOption('#opt-cat', { index: i }); assert.strictEqual(await page.locator('#opt-nav [aria-selected=true]').textContent(), name, 'the list follows the combo');
      const text = await page.locator('#opt-page').evaluate(e => [...e.querySelectorAll('legend, label, button, span.opt-lb, p.hint, option:checked')].map(x => x.textContent).join('\n') + '\n' + [...e.querySelectorAll('option')].map(x => x.textContent).join('\n'));
      for (const l of LABELS[name]) assert.ok(text.includes(l), `${name}: "${l}" is listed`);
      // no dead control: an enabled control is stored, live, or runs an action; a disabled one says why
      const dead = await page.locator('#opt-page').evaluate(e => [...e.querySelectorAll('input,select,button,textarea')].filter(x => !x.disabled && !x.dataset.k && !x.dataset.live && !x.dataset.act).map(x => x.outerHTML.slice(0, 80)));
      assert.deepStrictEqual(dead, [], `${name}: enabled controls that do nothing`);
      const mute = await page.locator('#opt-page').evaluate(e => [...e.querySelectorAll('input:disabled,select:disabled,button:disabled')].filter(x => !x.dataset.k && !x.closest('[title]')).map(x => x.outerHTML.slice(0, 80)));
      assert.deepStrictEqual(mute, [], `${name}: disabled controls without a tooltip`);
    }
    // the Tools page has only controls for outside tools: all disabled, all with the reason
    await go(page, 'tools'); assert.strictEqual(await page.locator('#opt-page input:not(:disabled), #opt-page button:not(:disabled)').count(), 0); assert.ok((await page.locator('#opt-page label[title]').first().getAttribute('title')).startsWith('Does not apply'));
    // the Undo page: the 17 questions (all checked), the two buttons, the maximum 16
    await go(page, 'undo'); assert.deepStrictEqual(await page.locator('#opt-page .opt-list label').allTextContents().then(l => l.map(t => t.trim())), UNDO17);
    assert.strictEqual(await page.locator('#opt-page .opt-list input:checked').count(), 17); assert.strictEqual(await page.inputValue('[data-k="undo.max"]'), '16');
    await page.click('#opt-cancel'); assert.deepStrictEqual(errs, []); await close(app);
  });

  test('options2: Undo page: the limit messages, Deselect All, Cancel discards, OK persists', async () => {
    const ud = tmp(), { app, page } = await launch(ud, { panel: false, undoPrompts: true }); await open(page); await go(page, 'undo');
    await page.fill('[data-k="undo.max"]', '99'); await page.press('[data-k="undo.max"]', 'Tab');
    await until(page, () => document.getElementById('opt-msg').open); assert.strictEqual(await page.textContent('#opt-msg .opt-tx'), 'The number cannot be over 64'); assert.strictEqual(await page.getAttribute('#opt-msg .opt-ic', 'data-icon'), 'error');
    await page.click('#opt-msg-ok'); assert.strictEqual(await page.inputValue('[data-k="undo.max"]'), '16', 'the value goes back'); assert.ok(await page.evaluate(() => document.getElementById('opt').open), 'the dialog stays open');
    await page.fill('[data-k="undo.max"]', ''); await page.click('#opt-ok'); // pressing OK with an empty box
    await until(page, () => document.getElementById('opt-msg').open); assert.strictEqual(await page.textContent('#opt-msg .opt-tx'), 'Enter a whole number.'); assert.strictEqual(await page.getAttribute('#opt-msg .opt-ic', 'data-icon'), 'warning');
    await page.click('#opt-msg-ok'); assert.ok(await page.evaluate(() => document.getElementById('opt').open)); assert.ok(!fs.existsSync(path.join(ud, 'options.json')), 'nothing saved by a refused OK');
    // Cancel after Deselect All and 20: the next time all are ticked and 16
    await page.click('[data-act=none]'); await page.fill('[data-k="undo.max"]', '20'); await page.click('#opt-cancel');
    await open(page); await go(page, 'undo'); assert.strictEqual(await page.locator('#opt-page .opt-list input:checked').count(), 17); assert.strictEqual(await page.inputValue('[data-k="undo.max"]'), '16'); assert.ok(!fs.existsSync(path.join(ud, 'options.json')));
    // OK after Deselect All and 20: unticked (the seven that apply here; the 10 with no question here stay as listed) and 20
    await page.click('[data-act=none]'); await page.fill('[data-k="undo.max"]', '20'); await ok(page);
    await open(page); await go(page, 'undo'); assert.strictEqual(await page.inputValue('[data-k="undo.max"]'), '20'); assert.strictEqual(await page.locator('#opt-page .opt-list input:checked').count(), 10); assert.strictEqual(await page.locator('#opt-page .opt-list input:enabled:checked').count(), 0);
    assert.strictEqual(await page.locator('#opt-page .opt-list input:disabled').count(), 10, 'the questions this application never asks are listed and disabled');
    const o = stored(ud); assert.strictEqual(o['undo.max'], 20); assert.strictEqual(o['undo.disp'], false); assert.strictEqual(o['undo.dnmap'], false); for (const k of ['macro', 'layprops', 'dflow', 'srcmodel', 'subsync']) assert.strictEqual(o['undo.' + k], false); assert.ok(!fs.existsSync(path.join(ud, 'options.json.tmp')));
    await page.click('[data-act=all]'); assert.strictEqual(await page.locator('#opt-page .opt-list input:enabled:checked').count(), 7); await page.click('#opt-cancel');
    // with its question switched off, Display Options no longer asks
    await cmd(page, 'displayOpts'); await until(page, () => document.getElementById('dsp').open); await page.click('#dsp-cancel');
    assert.ok(!(await page.evaluate(() => document.getElementById('uq').open))); await close(app);
  });

  test('options3: Maximum number of undo limits the history; 0 turns Undo off; a lower limit trims', async () => {
    const { app, page } = await launch(tmp(), { panel: false, undoPrompts: true });
    const edit = n => page.evaluate(k => { for (let i = 0; i < k; i++) { M.name = 'v' + i + Math.random(); commit(); } }, n);
    await load(page, model()); await edit(30); assert.strictEqual(await page.evaluate(() => hist.length), 17, 'the default keeps 16 steps back (and the current state)');
    await open(page); await go(page, 'undo'); await page.fill('[data-k="undo.max"]', '3'); await ok(page); assert.strictEqual(await page.evaluate(() => hist.length), 4, 'a lower limit trims at once');
    await edit(5); assert.strictEqual(await page.evaluate(() => hist.length), 4); let n = 0; while (await page.evaluate(() => hi > 0)) { await cmd(page, 'undo'); n++; if (n > 10) break; } assert.strictEqual(n, 3, 'exactly three undo steps');
    await open(page); await go(page, 'undo'); await page.fill('[data-k="undo.max"]', '0'); await ok(page); await edit(2); assert.deepStrictEqual(await page.evaluate(() => [hist.length, hi]), [1, 0], 'no history'); const nm = await page.evaluate(() => M.name); await page.keyboard.press('Control+z'); assert.strictEqual(await page.evaluate(() => M.name), nm, 'nothing to undo');
    await close(app);
  });

  test('options4: the file is per user, atomic and validated: restart keeps it, corrupt falls back, a hand-edited file is repaired key by key, the renderer cannot write rubbish', async () => {
    const ud = tmp(); let { app, page } = await launch(ud, { panel: false, undoPrompts: true });
    await open(page); await go(page, 'logical'); await page.fill('[data-k="lg.entLen"]', '80'); await page.check('[data-k="lg.case"][value=upper]'); await ok(page); await close(app);
    assert.strictEqual(stored(ud)['lg.entLen'], 80); assert.ok(!fs.existsSync(path.join(ud, 'options.json.tmp')));
    ({ app, page } = await launch(ud, { panel: false, undoPrompts: true })); await open(page); await go(page, 'logical'); assert.strictEqual(await page.inputValue('[data-k="lg.entLen"]'), '80'); assert.ok(await page.isChecked('[data-k="lg.case"][value=upper]')); await page.click('#opt-cancel');
    // refused by the main process: unknown keys, wrong types, out of range, not an object
    for (const bad of [{ 'undo.max': 99 }, { ...(await page.evaluate(() => OPTS.cur)), 'undo.max': '5' }, { ...(await page.evaluate(() => OPTS.cur)), nope: 1 }, null, [1], 'x'])
      assert.ok((await page.evaluate(v => api.optionsSet(v), bad)).error, 'refused: ' + JSON.stringify(bad).slice(0, 40));
    assert.strictEqual(stored(ud)['undo.max'], 16, 'nothing changed'); await close(app);
    // a corrupt file: defaults, and the app works
    fs.writeFileSync(path.join(ud, 'options.json'), '{not json'); ({ app, page } = await launch(ud, { panel: false, undoPrompts: true }));
    assert.deepStrictEqual(await page.evaluate(() => OPTS.cur), await page.evaluate(() => OPTS.defaults())); await open(page); await go(page, 'undo'); assert.strictEqual(await page.inputValue('[data-k="undo.max"]'), '16'); await page.click('#opt-cancel'); await close(app);
    // a hand-edited file: the good keys stay, the bad ones take their defaults
    fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'lg.case': 'lower', 'undo.max': 'many', 'dir.models': '../etc', 'ph.target': 'oracle', 'app.autoSaveMin': 99999, '__proto__': { 'undo.max': 1 }, extra: { x: 1 } }));
    ({ app, page } = await launch(ud, { panel: false, undoPrompts: true }));
    const cur = await page.evaluate(() => OPTS.cur); assert.strictEqual(cur['lg.case'], 'lower'); assert.strictEqual(cur['ph.target'], 'oracle'); assert.strictEqual(cur['undo.max'], 16); assert.strictEqual(cur['dir.models'], ''); assert.strictEqual(cur['app.autoSaveMin'], 5);
    await close(app);
  });

  test('options5: a new model starts from the Logical, Name Handling, Physical, Display and Object Types options; the model stays valid', async () => {
    const ud = tmp(), { app, page } = await launch(ud);
    await open(page); await go(page, 'logical'); await page.fill('[data-k="lg.entLen"]', '30'); await page.check('[data-k="lg.case"][value=lower]'); await page.fill('[data-k="lg.prefix"]', 'Rl'); await page.check('[data-k="lg.fkNote"][value=none]'); await page.check('[data-k="lg.notation"][value=idef1x]');
    await page.selectOption('[data-k="lg.dtype"]', 'VARCHAR'); await page.fill('[data-k="lg.width"]', '40'); await page.check('[data-k="lg.null"][value=no]');
    assert.ok(await page.isDisabled('[data-k="lg.scale"]'), 'VARCHAR has no scale'); await page.selectOption('[data-k="lg.dtype"]', 'DATE'); assert.ok(await page.isDisabled('[data-k="lg.width"]')); await page.selectOption('[data-k="lg.dtype"]', 'VARCHAR');
    await go(page, 'physical'); await page.selectOption('[data-k="ph.target"]', 'snowflake');
    await go(page, 'names'); await page.check('[data-k="nh.ent"][value=complete]'); await page.check('[data-k="nh.attr"][value=partial]'); assert.ok(await page.isDisabled('[data-k="nh.childNst"]'), 'greyed until automatic translation is on'); await page.check('[data-k="nh.autoTranslate"]'); await page.uncheck('[data-k="nh.childNst"]'); await page.check('[data-k="nh.unify"]');
    await go(page, 'display'); await page.selectOption('[data-k="dp.lines"]', 'straight');
    await go(page, 'types'); await page.uncheck('[data-k="obj.rules"]'); await ok(page);
    await cmd(page, 'new'); const m = await page.evaluate(() => JSON.parse(JSON.stringify(M)));
    assert.deepStrictEqual(m.opt, { entNameLen: 30, caseShift: 'lower', rolePrefix: 'Rl', fkSync: 'none' }); assert.strictEqual(m.notation, 'idef1x'); assert.strictEqual(m.target, 'snowflake'); assert.strictEqual(m.lines, 'straight'); assert.deepStrictEqual(m.gen, { rules: false });
    assert.deepStrictEqual(m.nameHandling, { ent: 'complete', attr: 'partial', unify: true, autoTranslate: true, childNst: false }); assert.strictEqual(await page.evaluate(() => validate(M)), null); assert.strictEqual(await page.evaluate(() => entNameMax(M)), 30);
    // an attribute added without choosing a type takes the Default Datatype; the entity name length is the model's
    await page.evaluate(() => { M.e.push({ id: 'z', n: 'Z', x: 40, y: 40, a: [] }); sel = 'z'; commit(); panel(); });
    let got; await editEntity(page, 'attrs', async () => { await page.click('#ee [data-nattr]'); const row = page.locator('#ee tr.attr.sel'); got = [await row.locator('[data-k=t]').inputValue(), await row.locator('[data-k=nn]').isChecked()]; }); assert.deepStrictEqual(got, ['VARCHAR(40)', true]);
    // the existing model is not touched by later changes of the options, and the dialog saves nothing into a model file
    await open(page); await go(page, 'logical'); await page.fill('[data-k="lg.entLen"]', '70'); await ok(page); assert.strictEqual(await page.evaluate(() => M.opt.entNameLen), 30);
    assert.ok(!JSON.stringify(await page.evaluate(() => M)).includes('undo.max')); await close(app);
  });

  test('options6: Application: status bar, full path in the title, auto-save, the Colors & Fonts button', async () => {
    const ud = tmp(), dir = tmp(), file = path.join(dir, 'm.erm'), { app, page } = await launch(ud, { panel: false, undoPrompts: true });
    await open(page); assert.ok(await page.isChecked('[data-live=statusBar]')); assert.ok(await page.isChecked('[data-k="app.maximize"]')); assert.ok(!(await page.isChecked('[data-k="app.fullPath"]')));
    assert.ok(await page.isDisabled('[data-k="app.autoSaveMin"]'), 'Interval waits for Enable File Auto-Save'); await page.click('[data-act=fonts]'); await until(page, () => document.getElementById('cf').open); await page.click('#cf-cancel'); await page.click('#opt-cancel');
    // status bar and title path
    await load(page, model()); await stub(app, 'showSaveDialog', { canceled: false, filePath: file }); await page.keyboard.press('Control+s'); await until(page, () => !document.title.includes('*')); assert.strictEqual(await page.evaluate(() => document.title), 'm.erm – Archos DataLabs');
    await open(page); await page.uncheck('[data-live=statusBar]'); await page.check('[data-k="app.fullPath"]'); await ok(page);
    assert.ok(await page.evaluate(() => document.getElementById('status').hidden)); assert.strictEqual(await page.evaluate(() => document.title), `${file} – Archos DataLabs`);
    await open(page); assert.ok(!(await page.isChecked('[data-live=statusBar]')), 'the box shows the bar as it is'); await page.check('[data-live=statusBar]'); await page.click('#opt-cancel'); assert.ok(await page.evaluate(() => document.getElementById('status').hidden), 'Cancel changes nothing');
    // auto-save: writes the model's own file, never opens a dialog, a model with no file is left to the recovery file
    await open(page); await page.check('[data-k="app.autoSave"]'); assert.ok(await page.isEnabled('[data-k="app.autoSaveMin"]')); await page.fill('[data-k="app.autoSaveMin"]', '0'); await page.press('[data-k="app.autoSaveMin"]', 'Tab');
    await until(page, () => document.getElementById('opt-msg').open); assert.ok(/under 1|from 1 to 1440/.test(await page.textContent('#opt-msg .opt-tx'))); await page.click('#opt-msg-ok'); await page.fill('[data-k="app.autoSaveMin"]', '1'); await ok(page);
    assert.ok(await page.evaluate(() => optTimer !== null), 'the timer runs');
    await page.evaluate(() => { M.e[0].n = 'Renamed'; commit(); }); await page.evaluate(() => optsAutoSave()); assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).e[0].n, 'Renamed'); assert.ok(!(await page.evaluate(() => dirty)));
    await app.evaluate(({ dialog }) => { dialog.showSaveDialog = async () => { global.__asked = (global.__asked || 0) + 1; return { canceled: true }; }; });
    await cmd(page, 'new'); await page.evaluate(() => { M.name = 'untitled work'; commit(); }); await page.evaluate(() => optsAutoSave()); const asked = await app.evaluate(() => global.__asked || 0); assert.strictEqual(asked, 0, 'no dialog from auto-save');
    await open(page); await page.uncheck('[data-k="app.autoSave"]'); await ok(page); assert.ok(await page.evaluate(() => optTimer === null), 'switched off: no timer'); await close(app);
  });

  test('options7: Directories: Models and Database Scripts and Reports; the last used folder wins while it is ticked; bad paths are refused', async () => {
    const ud = tmp(), models = tmp(), scripts = tmp(), reports = tmp(), other = tmp(), { app, page } = await launch(ud, { panel: false, undoPrompts: true });
    await open(page); await go(page, 'dirs');
    for (const bad of ['relative/dir', '../up', 'javascript:alert(1)', 'file:///etc/passwd', '/a\u0007b']) { await page.fill('[data-k="dir.models"]', bad); await page.press('[data-k="dir.models"]', 'Tab'); await until(page, () => /full folder path/.test(document.querySelector('#opt p.chk-error').textContent)); assert.strictEqual(await page.inputValue('[data-k="dir.models"]'), '', 'refused: ' + bad.slice(0, 20)); }
    assert.ok(!fs.existsSync(path.join(ud, 'options.json'))); assert.ok((await page.evaluate(() => api.optionsSet({ ...OPTS.cur, 'dir.models': '/a/' + 'b'.repeat(1100) }))).error, 'the main process refuses a path longer than the box allows');
    await page.fill('[data-k="dir.models"]', models); await page.fill('[data-k="dir.scripts"]', scripts); await page.fill('[data-k="dir.reports"]', reports); await ok(page);
    assert.deepStrictEqual([stored(ud)['dir.models'], stored(ud)['dir.scripts'], stored(ud)['dir.reports']], [models, scripts, reports]);
    const rec = () => app.evaluate(({ dialog }) => { dialog.showOpenDialog = async (w, o) => { global.__o = o; return { canceled: true }; }; dialog.showSaveDialog = async (w, o) => { global.__s = o; return { canceled: true }; }; });
    await rec(); await cmd(page, 'open'); await until(page, () => true); assert.strictEqual((await app.evaluate(() => global.__o)).defaultPath, models, 'Open starts in the Models folder');
    await page.evaluate(() => { M.name = 'x'; commit(); }); await page.keyboard.press('Control+s'); await until(page, () => true); assert.strictEqual(path.dirname((await app.evaluate(() => global.__s)).defaultPath), models, 'Save too');
    await page.evaluate(() => api.exportText({ name: 'x.sql', text: 'select 1' })); assert.strictEqual(path.dirname((await app.evaluate(() => global.__s)).defaultPath), scripts, 'Export SQL starts in Database Scripts');
    assert.strictEqual((await page.evaluate(() => api.reportDir())).dir, path.join(reports, 'Archos DataLabs Reports'));
    // a model saved elsewhere becomes "the last used directory" while the box is ticked
    const f = path.join(other, 'm.erm'); await stub(app, 'showSaveDialog', { canceled: false, filePath: f }); await page.evaluate(() => { M.name = 'y'; commit(); }); await page.keyboard.press('Control+s'); await until(page, () => !document.title.includes('*'));
    await rec(); await cmd(page, 'open'); await until(page, () => true); assert.strictEqual((await app.evaluate(() => global.__o)).defaultPath, other, 'the last used folder');
    await open(page); await go(page, 'dirs'); await page.uncheck('[data-k="dir.useLast"]'); await ok(page); await rec(); await cmd(page, 'open'); await until(page, () => true); assert.strictEqual((await app.evaluate(() => global.__o)).defaultPath, models, 'unticked: the Models folder');
    // a folder that does not exist is not offered
    fs.rmSync(models, { recursive: true }); await rec(); await cmd(page, 'open'); await until(page, () => true); assert.strictEqual((await app.evaluate(() => global.__o)).defaultPath, undefined); await close(app);
  });

  test('options8: Display: the page shows and sets the display options in force; the ticks of the two questions and the partial layout warning are the same options', async () => {
    const ud = tmp(), { app, page } = await launch(ud, { panel: false, undoPrompts: true }); await load(page, model());
    await open(page); await go(page, 'display'); assert.ok(await page.isChecked('[data-live=rcard]') && await page.isChecked('[data-live=verbs]') && await page.isChecked('[data-live=bmp]')); assert.ok(!(await page.isChecked('[data-live=shadow]')) && !(await page.isChecked('[data-live=grid]')));
    assert.strictEqual(await page.inputValue('[data-live=mode]'), 'model');
    await page.check('[data-live=shadow]'); await page.check('[data-live=grid]'); await page.uncheck('[data-live=verbs]'); await page.check('[data-live=types]'); await page.selectOption('[data-live=mode]', 'physical'); await ok(page);
    assert.deepStrictEqual(await page.evaluate(() => [DISP.shadow, DISP.grid, DISP.verbs, DISP.types, DISP.detail, DISP.pdetail]), [true, true, false, true, 'physical', 'physical']);
    assert.strictEqual(await page.evaluate(() => localStorage.getItem('er.disp.shadow')), '1', 'remembered like the Display Options dialog does');
    await open(page); await go(page, 'display'); assert.ok(await page.isChecked('[data-live=shadow]')); assert.strictEqual(await page.inputValue('[data-live=mode]'), 'physical'); await page.click('#opt-cancel');
    // "Do not display this dialog again" turns the option off; the Undo page shows it
    await page.evaluate(() => { DISP.detail = 'all'; }); await cmd(page, 'displayOpts'); await until(page, () => document.getElementById('uq').open); await page.check('#uq-skip'); await page.click('#uq-yes'); await until(page, () => document.getElementById('dsp').open); await page.click('#dsp-cancel');
    assert.strictEqual(stored(ud)['undo.disp'], false); await open(page); await go(page, 'undo'); assert.ok(!(await page.locator('[data-k="undo.disp"]').isChecked())); await page.check('[data-k="undo.disp"]'); await ok(page);
    await cmd(page, 'displayOpts'); await until(page, () => document.getElementById('uq').open); await page.click('#uq-no'); // ticked again: asked again
    await close(app);
  });

  test('options9: Schema Objects: the Trigger actions a new relationship starts with; the Diagram page switches the partial layout warning', async () => {
    const ud = tmp(), { app, page } = await launch(ud, { panel: false, undoPrompts: true }); await load(page, model());
    await open(page); await go(page, 'schema'); assert.ok(await page.isDisabled('[title^="Does not apply"] select >> nth=0')); assert.deepStrictEqual(await page.locator('[data-k="sc.pd"] option').allTextContents(), ['None', 'Restrict', 'Cascade', 'Set Null', 'Set Default']); assert.deepStrictEqual(await page.locator('[data-k="sc.ci"] option').allTextContents(), ['None', 'Restrict']);
    await page.selectOption('[data-k="sc.pd"]', 'C'); await page.selectOption('[data-k="sc.pu"]', 'R'); await page.selectOption('[data-k="sc.ci"]', 'R'); await ok(page);
    await page.evaluate(() => { createRel('e0', 'e1', { card: '1:N' }); }); await until(page, () => M.r.length === 1);
    assert.deepStrictEqual(await page.evaluate(() => M.r[0].trg), { p: { u: 'R', d: 'C' }, c: { i: 'R' } }); assert.strictEqual(await page.evaluate(() => validate(M)), null);
    const ddl = await page.evaluate(() => sql(JSON.parse(JSON.stringify(M)), 'postgres')); assert.ok(/ON DELETE CASCADE/.test(ddl) && /ON UPDATE RESTRICT/.test(ddl), ddl);
    await load(page, model(3)); await page.evaluate(() => { createRel('e0', 'e1', { card: 'N:M' }); }); await until(page, () => M.r.length === 1); assert.strictEqual(await page.evaluate(() => M.r[0].trg), undefined, 'a non-specific relationship has no trigger actions');
    // the partial layout warning
    await load(page, model(3)); await page.evaluate(() => { sel = 'e0'; multi.add('e0'); }); await open(page); await go(page, 'diagram'); assert.ok(await page.isChecked('[data-k="dg.partialWarn"]')); await page.uncheck('[data-k="dg.partialWarn"]'); await ok(page);
    assert.strictEqual(stored(ud)['dg.partialWarn'], false); assert.strictEqual(await page.evaluate(() => lpAsk()), true, 'no question when it is off'); await close(app);
  });

  test('options10: hostile text in the Options boxes never reaches the markup or the file', async () => {
    const ud = tmp(), { app, page } = await launch(ud, { panel: false, undoPrompts: true }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await open(page); await go(page, 'logical'); const evil = '"><img src=x onerror=window.__pwn=1>';
    await page.fill('[data-k="lg.prefix"]', evil); await go(page, 'dirs'); await go(page, 'logical'); assert.strictEqual(await page.inputValue('[data-k="lg.prefix"]'), evil, 'kept as text'); assert.strictEqual(await page.locator('#opt-page img').count(), 0);
    assert.ok(!(await page.evaluate(() => window.__pwn)));
    for (const t of ['abc', '-1', '1e3', '9'.repeat(40), ' ', '0x1f']) { await page.fill('[data-k="lg.entLen"]', t); await page.press('[data-k="lg.entLen"]', 'Tab'); await until(page, () => document.getElementById('opt-msg').open); await page.click('#opt-msg-ok'); assert.strictEqual(await page.inputValue('[data-k="lg.entLen"]'), '65', 'bad number: ' + t); }
    await ok(page); const o = stored(ud); assert.strictEqual(o['lg.prefix'], evil); assert.strictEqual(o['lg.entLen'], 65);
    await cmd(page, 'new'); assert.strictEqual(await page.evaluate(() => M.opt.rolePrefix), evil); assert.strictEqual(await page.evaluate(() => validate(M)), null); assert.deepStrictEqual(errs, []); await close(app);
  });

  test('options11: Data Dictionary page: the drag question, the migrate box, the dictionary-name box and Definition Updating are live and stored; the name radios wait for their box', async () => {
    const ud = tmp(), { app, page } = await launch(ud, { panel: false, undoPrompts: true }); await open(page); await go(page, 'dict');
    assert.deepStrictEqual(await page.locator('input[data-k="dd.drag"]').evaluateAll(l => l.map(x => [x.disabled, x.checked])), [[false, true], [false, false], [false, false]], 'three live radios, Display warning ticked');
    assert.strictEqual(await page.locator('input[data-k="dd.migrate"]').isChecked(), true);
    assert.strictEqual(await page.locator('#opt-page input:disabled').count(), 2, 'only the two name radios are off, until their box is ticked');
    await page.check('input[data-k="dd.drag"][value=n]'); await page.uncheck('input[data-k="dd.migrate"]'); await page.check('input[data-k="dd.show"]'); await page.check('input[data-k="dd.fmt"][value=dn]'); await page.check('input[data-k="dd.defn"][value=d]'); await ok(page);
    const o = stored(ud); assert.strictEqual(o['dd.drag'], 'n'); assert.strictEqual(o['dd.migrate'], false); assert.deepStrictEqual([o['dd.show'], o['dd.fmt'], o['dd.defn']], [true, 'dn', 'd']);
    await open(page); await go(page, 'dict'); assert.strictEqual(await page.locator('input[data-k="dd.drag"][value=n]').isChecked(), true); await page.click('#opt-cancel'); await close(app);
  });
};
