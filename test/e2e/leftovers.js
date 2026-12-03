// Browser tests for the relationship / attribute / display leftovers: the foreign key attribute form, Create Domain, Units, physical display defaults,
// relationship texts, Relationship Color submenu, Colors & Fonts, key-less non-specific relationships.
const assert = require('assert');
const { cancelEe, launch, stub, tmp, until, cmd, relTool, editAttribute, openDisplay } = require('../helpers');

const ENT = (id, n, x, y, extra = {}) => ({ id, n, x, y, a: [{ id: id + '1', n: n + ' Id', t: 'CHAR(10)', pk: true }], ...extra });
const MODEL = (more = []) => ({ v: 2, target: 'postgres', views: [], e: [ENT('p', 'P', 80, 60), ENT('c', 'C', 440, 140), ...more], r: [{ id: 'r1', p: 'p', c: 'c', ident: false, card: '1:N', opt: false }] });
const setModel = (page, model, select) => page.evaluate(([m, s]) => { load(m, null, true); if (s) { sel = s; panel(); draw(); } }, [model, select || null]);
const lineAt = (page, f = 0.15) => page.evaluate(k => { const p = document.querySelector('#cv g[data-r] path.rel'), q = p.getPointAtLength(p.getTotalLength() * k), m = p.getScreenCTM(); return { x: q.x * m.a + m.e, y: q.y * m.d + m.f }; }, f);
const menuItem = async (page, at, ...labels) => { await page.mouse.click(at.x, at.y, { button: 'right' }); for (const l of labels) await page.locator('.menu .mi .ml', { hasText: new RegExp(`^${l.replace(/[()]/g, '\\$&')}$`) }).first().click(); };
const fkIndex = page => page.evaluate(() => M.e.find(e => e.id === 'c').a.findIndex(a => a.fk));

module.exports = test => {
  test('left1: the foreign key attribute form: rolenames, Synchronize Column Rolename, Edit Foreign Key Datatype and Allow Nulls', async () => {
    const { app, page } = await launch(tmp());
    await setModel(page, MODEL(), 'c'); const i = await fkIndex(page);
    await editAttribute(page, i, async () => {
      assert.ok(await page.locator('#ae [data-ap=n]').isDisabled(), 'Attribute Name is read-only for a foreign key'); assert.ok(await page.locator('#ae [data-ap=dom]').isDisabled(), 'Domain Name is disabled');
      assert.ok(await page.locator('#ae [data-ap=t]').isDisabled() && await page.locator('#ae [data-aenn]').first().isDisabled(), 'datatype and Allow Nulls are locked until Edit Foreign Key Datatype is ticked');
      assert.ok(await page.locator('#ae [data-afk=sync]').isChecked() && await page.locator('#ae [data-afk=crole]').isDisabled(), 'synchronized by default');
      await page.fill('#ae [data-afk=role]', 'Buyer'); assert.strictEqual(await page.inputValue('#ae [data-afk=crole]'), 'Buyer', 'the column rolename follows the logical one');
      await page.uncheck('#ae [data-afk=sync]'); await page.fill('#ae [data-afk=crole]', 'buyer_col');
      await page.check('#ae [data-afk=ov]'); assert.ok(await page.locator('#ae [data-ap=t]').isEnabled(), 'ticking Edit Foreign Key Datatype unlocks the datatype');
      await page.fill('#ae [data-ap=t]', 'VARCHAR(20)'); await page.locator('#ae [data-aenn="0"]').check();
    });
    const a = await page.evaluate(() => M.e.find(e => e.id === 'c').a.find(a => a.fk));
    assert.deepStrictEqual([a.n, a.fk.role, a.fk.crole, a.fk.ov, a.fk.nul, a.t], ['Buyer', 'Buyer', 'buyer_col', true, true, 'VARCHAR(20)'], 'the logical name is the rolename; the column rolename, datatype and Allow Nulls are the column\'s own');
    assert.strictEqual(await page.evaluate(() => M.r[0].opt), false, 'the relationship existence stays Mandatory');
    const ddl = await page.evaluate(() => toSchema(JSON.parse(JSON.stringify(M)), 'postgres').tables.find(t => t.name === 'C').columns.map(c => [c.name, c.type, c.nullable]));
    assert.deepStrictEqual(ddl.find(c => c[0] === 'buyer_col'), ['buyer_col', 'varchar(20)', true], 'the physical column is the Default Column Rolename with its own type and nulls');
    // a name clash is refused; unticking the override puts the parent's type back
    await editAttribute(page, i, async () => { await page.fill('#ae [data-afk=role]', 'C Id'); await page.click('#ae-ok'); assert.ok(/already an attribute/.test(await page.textContent('#ae-err')), 'a rolename that is already an attribute is refused'); await page.fill('#ae [data-afk=role]', 'Buyer'); await page.uncheck('#ae [data-afk=ov]'); });
    const b = await page.evaluate(() => M.e.find(e => e.id === 'c').a.find(a => a.fk)); assert.deepStrictEqual([b.fk.ov, b.fk.nul, b.t], [undefined, undefined, undefined], 'the parent\'s datatype again');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('left2: Create Domain is enabled only for a name that is not an existing domain; Save binds the attribute to the new domain', async () => {
    const { app, page } = await launch(tmp());
    const m = MODEL(); m.domains = [{ id: 'd1', n: 'Existing', an: 'x', cn: 'x', t: 'CHAR(10)' }]; m.e[0].a.push({ id: 'p2', n: 'E2', t: 'CHAR(10)', pk: false }); await setModel(page, m, 'p');
    await editAttribute(page, 1, async () => {
      assert.ok(await page.locator('#ae [data-adc]').isDisabled(), 'grey while no new name is typed');
      await page.fill('#ae [data-adn]', 'existing'); assert.ok(await page.locator('#ae [data-adc]').isDisabled(), 'grey for an existing domain\'s name');
      await page.fill('#ae [data-adn]', 'NewDom'); assert.ok(await page.locator('#ae [data-adc]').isEnabled(), 'enabled for a new name'); await page.check('#ae [data-adc]');
    });
    const r = await page.evaluate(() => { const d = M.domains.find(x => x.n === 'NewDom'); return { d, a: M.e[0].a[1], validate: validate(M) }; });
    assert.ok(r.d && r.a.dom === r.d.id && r.d.t === 'CHAR(10)' && r.d.an === 'E2' && r.validate === null, 'a new domain made from the attribute, and the attribute bound to it');
    // Cancel of the entity editor leaves no domain behind
    await page.click('#pn #ee-open'); await until(page, () => document.getElementById('ee').open); await page.click('#ee [data-et=attrs]'); await page.locator('#ee [data-ae="1"]').click(); await until(page, () => document.getElementById('ae').open);
    await page.fill('#ae [data-adn]', 'Ghost'); await page.check('#ae [data-adc]'); await page.click('#ae-ok'); await cancelEe(page);
    assert.strictEqual(await page.evaluate(() => M.domains.some(d => d.n === 'Ghost')), false, 'cancelled with the entity editor: no domain');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('left3: the Diagram tab Units combo (Inches, CM\'s), the physical model\'s defaults, and the options not drawn here', async () => {
    const { app, page } = await launch(tmp());
    await setModel(page, MODEL()); await openDisplay(page); await page.click('#dsp [data-dt=diagram]');
    assert.deepStrictEqual(await page.locator('#dsp [data-o=gunit] option').allTextContents(), ['Inches', "CM's"], 'two units'); await page.click('#dsp-cancel');
    await openDisplay(page); await page.click('#dsp [data-dt=entity]');
    const off = await page.locator('#dsp #dsp-opts label.off').allTextContents(), all = (await page.locator('#dsp #dsp-opts label').allTextContents()).map(t => t.trim());
    assert.deepStrictEqual(all, ['Datatype', 'Domain', 'Null Option', 'Alternate Key', 'Inversion Entry', 'Owner', 'Display Table Names', 'Display Column Names', 'Hidden Attributes Marker', 'Indexes', 'Custom Properties', 'Custom Property Values', 'Default', 'Name Compartment', 'Wrap Name', 'Security Classification', 'Security Classification Values', 'Attribute Bitmaps'], 'the entity options in their order');
    assert.deepStrictEqual(off.map(t => t.trim()), ['Custom Property Values', 'Security Classification Values'], 'every option is live; only the two sub-options wait for their parent');
    assert.strictEqual(await page.locator('#dsp [data-dt=entity]').textContent(), 'Entity'); await page.click('#dsp-cancel');
    // a physical model: the tab is Table, Physical Attribute Ordering is the default level and no datatype / null option is on
    await page.evaluate(() => { $('viewmode').value = 'physical'; $('viewmode').dispatchEvent(new Event('change')); });
    await until(page, () => phys()); {
      await openDisplay(page); assert.strictEqual(await page.locator('#dsp [data-dt=entity]').textContent(), 'Table'); await page.click('#dsp [data-dt=entity]');
      assert.strictEqual(await page.locator('#dsp input[data-o=pdetail]:checked').getAttribute('value'), 'physical', 'Physical Attribute Ordering'); assert.strictEqual(await page.locator('#dsp [data-o=types]').isChecked(), false);
      assert.ok((await page.locator('#dsp #dsp-opts label').allTextContents()).some(t => t.trim() === 'Display Entity Names'), 'worded the other way round in a physical model'); await page.click('#dsp-cancel');
    }
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('left4: relationship texts: containment, constraint and business names, trigger action rows, Full Rolename, exactly 1', async () => {
    const { app, page } = await launch(tmp());
    const m = MODEL(); Object.assign(m.r[0], { cnt: { c: true }, cname: 'ConNm', bn: 'BizNm', cd: 'n', cn: 1, trg: { p: { d: 'SD', u: 'C' } } }); await setModel(page, m);
    await page.evaluate(() => { Object.assign(DISP, { rcn: true, rbn: true, rtrg: true, rcont: true, rfull: true }); draw(); });
    const t = await page.locator('#cv svg text, #cv text').allTextContents(); const has = x => t.some(s => s.trim() === x);
    assert.ok(has('ConNm') && has('BizNm') && has('<C contains P>') && has('D:D') && has('U:C') && has('1'), 'texts: ' + t.join('|'));
    const y = n => page.evaluate(x => { const el = [...document.querySelectorAll('#cv text')].find(e => e.textContent === x); return +el.getAttribute('y'); }, n);
    assert.ok((await y('ConNm')) < (await y('BizNm')), 'the constraint name above, the business name below');
    assert.ok(await page.locator('#cv g[data-r] path.rel').first().getAttribute('marker-end').then(v => /barE/.test(v)), 'Exactly 1: the short bar at the child end');
    await page.evaluate(() => { Object.assign(DISP, { rcont: false }); draw(); }); assert.ok(!(await page.locator('#cv text').allTextContents()).some(s => /contains/.test(s)), 'Containment off: the text is gone');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('left5: Relationship Color submenu and Colors & Fonts', async () => {
    const { app, page } = await launch(tmp());
    const m = MODEL(); m.e[0].col = '#aa3300'; await setModel(page, m);
    let at = await lineAt(page); await menuItem(page, at, 'Relationship Color', 'Inherit Relation Color From Parent Entity Color'); await until(page, () => M.r[0].cinh === true);
    assert.ok(/#aa3300/.test(await page.locator('#cv g[data-r] path.rel').first().getAttribute('style')), 'the line takes the parent entity colour');
    await menuItem(page, at, 'Relationship Color', 'Edit Settings…'); await until(page, () => document.getElementById('rcol').open); await page.locator('#rcol-in').evaluate(i => { i.value = '#112233'; }); await page.click('#rcol-ok');
    await until(page, () => M.r[0].col === '#112233' && M.r[0].cinh === undefined);
    await menuItem(page, at, 'Relationship Color', 'Set Relationship(s) to Use Submodel Defaults'); await until(page, () => M.r[0].col === undefined);
    // Colors & Fonts: the empty diagram's menu
    const r = await page.locator('#cv').boundingBox(); await page.mouse.click(r.x + r.width - 60, r.y + 60, { button: 'right' });
    await page.locator('.menu .mi .ml', { hasText: /^Colors & Fonts…$/ }).click(); await until(page, () => document.getElementById('cf').open);
    await page.click('#cf [data-ct=fonts]'); const roles = await page.locator('#cf [data-cs] option').count(); assert.strictEqual(roles, 23, 'the 22 fonts, then All Diagram Objects');
    await page.fill('#cf [data-cf=f]', 'Courier New'); await page.fill('#cf [data-cf=s]', '15'); await page.selectOption('#cf [data-cf=st]', 'Bold Italic'); await page.check('#cf [data-cf=u]');
    await page.click('#cf-ok'); await until(page, () => !document.getElementById('cf').open);
    assert.deepStrictEqual(await page.evaluate(() => M.fonts), { en: { f: 'Courier New', s: 15, b: true, i: true, u: true } });
    assert.ok(/text\.f-en\{font-family:"Courier New";font-size:15px/.test(await page.locator('#cv style').first().textContent()), 'the entity names are drawn with it');
    assert.ok(await page.evaluate(() => getComputedStyle(document.querySelector('#cv text.f-en')).fontSize) === '15px');
    // a hostile family is refused by the dialog and never reaches the CSS
    await page.mouse.click(r.x + r.width - 60, r.y + r.height - 60, { button: 'right' }); { const it = page.locator('.menu .mi .ml', { hasText: /^Colors & Fonts…$/ }), b = await it.boundingBox(); await page.mouse.move(b.x + 5, b.y + 5); await it.click(); } // the pointer may rest on a submenu item of the long menu: move onto the item first await until(page, () => document.getElementById('cf').open);
    await page.click('#cf [data-ct=fonts]'); // the dialog opens on its Colors tab (its first tab)
    await page.fill('#cf [data-cf=f]', 'x";}body{background:red}'); await page.click('#cf-ok'); assert.ok(/letters, digits/.test(await page.textContent('#cf-err')), 'refused'); assert.ok((await page.evaluate(() => M.fonts.en.f)) === 'Courier New');
    await page.click('#cf-cancel'); await page.keyboard.press('Control+z');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('left6: a non-specific relationship between key-less entities is drawn; its physical model gets an empty junction table', async () => {
    const { app, page } = await launch(tmp());
    await setModel(page, { v: 2, target: 'postgres', views: [], r: [], e: [{ id: 'k1', n: 'NoKey', x: 80, y: 60, a: [] }, { id: 'k2', n: 'NoKey2', x: 440, y: 160, a: [] }] });
    await relTool(page, 'nm');
    const b1 = await page.locator('#cv g[data-e="k1"] .box').boundingBox(), b2 = await page.locator('#cv g[data-e="k2"] .box').boundingBox();
    await page.mouse.click(b1.x + b1.width / 2, b1.y + 6); await page.mouse.click(b2.x + b2.width / 2, b2.y + 6); await until(page, () => M.r.length === 1);
    assert.strictEqual(await page.evaluate(() => M.r[0].card), 'N:M', 'no error, no prompt');
    const j = await page.evaluate(() => { const C = JSON.parse(JSON.stringify(M)); resolveNM(C, C.r[0].id); const e = C.e.find(x => x.n === 'NoKey NoKey2'); return e && [e.a.length, C.r.length]; });
    assert.deepStrictEqual(j, [0, 2], 'junction "NoKey NoKey2": no columns, both relationships');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
