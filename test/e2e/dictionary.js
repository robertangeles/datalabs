// Data Dictionary objects, their editors, bindings, and naming standards.
const assert = require('assert');
const { launch, stub, tmp, until, cmd, addEmpty, nameEntity, addAttribute } = require('../helpers');

module.exports = test => {
  const close = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
  const dict = page => page.click('#explorer [data-extab=dict]');
  const menu = async (page, row, item) => { await page.click(`#explorer ${row}`, { button: 'right' }); await page.locator(`.menu .mi:has-text("${item}")`).first().click(); await until(page, () => document.getElementById('dd').open); };
  const ddOk = page => page.click('#dd-ok');
  const seed = (page, fn) => page.evaluate(`(${fn})(); commit(); panel(); draw(); SH.exRender();`);
  const withCustomer = async page => { await addEmpty(page); await nameEntity(page, 'Customer'); await addAttribute(page, { n: 'Status' }); };

  test('dictionary: the tree lists the nodes in order; every new object opens with an empty name and OK waits for it', async () => {
    const { app, page } = await launch(tmp());
    await dict(page);
    assert.deepStrictEqual(await page.locator('#explorer [data-ddn]').allTextContents().then(a => a.map(t => t.replace(/\s*\d+$/, '').replace(/^[▸▾]/, ''))), ['Main', 'Custom Properties', 'Security Classification Information', 'Default Values', 'Validation Rules', 'Allowed Values', 'Naming Conventions', 'User Datatypes', 'Domains', 'Reusable Procedural Logic']);
    await menu(page, '[data-ddn=defaults]', 'New Default Value ...'); assert.strictEqual(await page.inputValue('#dd [data-d=n]'), '', 'no default name'); assert.strictEqual(await page.locator('#dd-ok').isDisabled(), true);
    await page.fill('#dd [data-d=n]', 'DefActive'); assert.strictEqual(await page.locator('#dd-ok').isDisabled(), false); await page.fill('#dd [data-d=x]', "'A'"); await ddOk(page);
    await menu(page, '[data-ddn=rules]', 'New Validation Rule ...'); assert.strictEqual(await page.inputValue('#dd [data-d=x]'), '@var ', 'the rule value opens with the column placeholder'); await page.fill('#dd [data-d=n]', 'PosRule'); await page.fill('#dd [data-d=x]', '@var > 0'); await ddOk(page);
    await menu(page, '[data-ddn=domains]', 'New Domain ...');
    assert.deepStrictEqual(await page.locator('#dd-tabs button').allTextContents(), ['Datatype', 'Default Value', 'Validation Rule/Constraint', 'Allowed Values', 'Naming Standards', 'Definition', 'Note', 'Override Controls', 'Custom Property Bindings', 'Binding Information']);
    await page.fill('#dd [data-d=n]', 'Status Code'); await page.fill('#dd [data-d=an]', 'Status'); assert.strictEqual(await page.locator('#dd-ok').isDisabled(), true, 'all three names are needed'); await page.fill('#dd [data-d=cn]', 'status');
    assert.strictEqual(await page.locator('#dd [data-d=rp]').isChecked(), true, 'Receive Parent Modifications is ticked'); await page.click('#dd [data-dt="Default Value"]'); await page.selectOption('#dd [data-d=df]', { label: 'DefActive' }); await page.click('#dd [data-dt="Validation Rule/Constraint"]'); await page.selectOption('#dd [data-d=ru]', { label: 'PosRule' });
    await page.click('#dd [data-dt="Override Controls"]'); assert.strictEqual(await page.locator('#dd input[type=radio]:checked').count() >= 9, true, 'every override control has a default'); await ddOk(page);
    assert.deepStrictEqual(await page.evaluate(() => [M.defaults[0].n, M.defaults[0].x, M.rules[0].x, M.domains[0].n, M.domains[0].t, !!M.domains[0].df, !!M.domains[0].ru]), ['DefActive', "'A'", '@var > 0', 'Status Code', 'CHAR(10)', true, true]);
    await menu(page, '[data-ddn=attachments]', 'New Custom Property Type ...'); await page.click('#dd [data-dt="Custom Property Type Usage"]'); assert.strictEqual(await page.locator('#dd [data-use]').count(), 28 + 2, 'all usage classes (and Select All / Deselect All)'); await page.click('#dd [data-dt=Name]'); await page.fill('#dd [data-d=n]', 'Data Owner'); await ddOk(page);
    await menu(page, '[data-dd^="atype:"]', 'New Custom Property ...'); await page.click('#dd [data-dt=Value]'); assert.deepStrictEqual(await page.locator('#dd [data-d=vt] option').allTextContents(), ['Boolean', 'Date', 'External File Path', 'Numeric', 'Text', 'Text List', 'Time']); assert.strictEqual(await page.inputValue('#dd [data-d=vt]'), 'text');
    await page.click('#dd [data-dt=Name]'); await page.fill('#dd [data-d=n]', 'Owner Name'); await page.click('#dd [data-dt=Value]'); await page.fill('#dd [data-d=v]', 'Jane Doe'); await ddOk(page);
    await page.click('#explorer [data-ddn=security]', { button: 'right' }); await page.locator('.menu .mi:has-text("Generate Default Security Information")').click(); await until(page, () => M.secprops && M.secprops.length === 3);
    assert.deepStrictEqual(await page.evaluate(() => M.secprops.map(p => p.n).sort()), ['Compliance Mapping', 'Privacy Level', 'Security Impact']); assert.strictEqual(await page.evaluate(() => validate(M)), null);
    await close(app);
  });

  test('dictionary: the attribute editor binds a domain, default, rule, allowed value, custom property and security property, and the DDL follows', async () => {
    const { app, page } = await launch(tmp()); await withCustomer(page);
    await seed(page, () => { const X = DDO; X.add(M, 'default', { n: 'DefActive', x: "'A'" }); X.add(M, 'rule', { n: 'Status Rule', x: "@var IN ('A','I')" }); X.add(M, 'refval', { n: 'Status Values', k: 'list', items: [{ v: 'A', d: 'Active' }] });
      const t = X.add(M, 'atype', { n: 'Data Owner' }); X.add(M, 'att', { ty: t.id, n: 'Owner Name', vt: 'text', v: 'Jane Doe' }); X.genSecurity(M); X.add(M, 'domain', { n: 'Status Code', an: 'State', cn: 'state', t: 'CHAR(1)' }); });
    await page.evaluate(() => { sel = M.e[0].id; panel(); }); await page.click('#pn #ee-open'); await until(page, () => document.getElementById('ee').open); await page.click('#ee [data-et=attrs]'); await page.locator('#ee [data-ae]').last().click(); await until(page, () => document.getElementById('ae').open);
    assert.deepStrictEqual(await page.locator('#ae .ee-tabs button').allTextContents(), ['Datatype', 'Default Value', 'Validation Rule/Constraint', 'Definition', 'Notes', 'Find Usages', 'Allowed Values', 'Naming Standards', 'Compare Options', 'Data Lineage', 'Security Information', 'Custom Property Bindings', 'Transfer Details Rules', 'Glossary', 'Metadata']);
    assert.strictEqual(await page.locator('#ae .ee-tabs button:has-text("Glossary")').isDisabled(), true, 'Glossary is greyed without a glossary server');
    const sub = t => page.click(`#ae [data-aet="${t}"]`);
    await sub('Default Value'); await page.selectOption('#ae [data-ap=df]', { label: 'DefActive' }); await sub('Validation Rule/Constraint'); await page.selectOption('#ae [data-ap=ru]', { label: 'Status Rule' }); await sub('Allowed Values'); await page.selectOption('#ae [data-ap=rv]', { label: 'Status Values' });
    assert.ok((await page.locator('#ae-body').innerText()).includes('Displayed Allowed Value is bound directly to the Attribute.'));
    await sub('Custom Property Bindings'); await page.click('#ae [data-bp^="sel:"]'); await page.click('#ae [data-bp=add]'); assert.strictEqual(await page.inputValue('#ae [data-bpv]'), 'Jane Doe', 'the value starts as the custom property\'s own');
    await sub('Security Information'); await page.locator('#ae [data-bp^="sel:"]').nth(1).click(); await page.click('#ae [data-bp=add]'); assert.strictEqual(await page.inputValue('#ae [data-bpv]'), 'NA', 'a bound property starts as its list default');
    await page.click('#ae-ok'); await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    const sql = await page.evaluate(() => sql(M, 'mysql')); assert.match(sql, /Status\s+CHAR\(10\)\s+DEFAULT 'A'\s*\n\s+CHECK \(Status IN \('A','I'\)\)/, sql);
    // a domain binds from the combo: the attribute starts from its names, the datatype greys behind Override Bound Data
    await page.evaluate(() => { sel = M.e[0].id; panel(); }); await page.click('#pn #ee-open'); await until(page, () => document.getElementById('ee').open); await page.click('#ee [data-et=attrs]'); await page.click('#ee [data-nattr]'); await page.locator('#ee [data-ae]').last().click(); await until(page, () => document.getElementById('ae').open);
    await page.selectOption('#ae [data-ap=dom]', { label: 'Status Code' }); assert.strictEqual(await page.inputValue('#ae [data-ap=n]'), 'State', 'the attribute name starts from the domain'); assert.strictEqual(await page.inputValue('#ae [data-ap=pn]'), 'state');
    assert.strictEqual(await page.locator('#ae [data-ap=t]').isDisabled(), true, 'the datatype is the domain\'s'); await page.check('#ae [data-aov=dt]'); assert.strictEqual(await page.locator('#ae [data-ap=t]').isDisabled(), false, 'Override Bound Data unlocks it');
    await page.uncheck('#ae [data-aov=dt]'); await page.click('#ae-ok'); await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.deepStrictEqual(await page.evaluate(() => { const a = M.e[0].a.find(x => x.n === 'State'); return [!!a.dom, a.ov]; }), [true, undefined]);
    // Binding Information is the same bindings seen from the dictionary object
    await dict(page); await page.click('#explorer [data-dd^="default:"]', { button: 'right' }); await page.locator('.menu .mi:has-text("View Default Value Bindings")').first().click(); await until(page, () => document.getElementById('ddvb').open); // (a read-only tree, not the editor)
    assert.ok((await page.locator('#ddvb .g4-body').innerText()).includes('Status'), 'View Bindings lists the bound attribute'); await page.click('#ddvb-close');
    assert.strictEqual(await page.evaluate(() => validate(M)), null); await close(app);
  });

  test('dictionary: deleting a domain asks and the column keeps its type; a user datatype is the column\'s datatype', async () => {
    const { app, page } = await launch(tmp()); await withCustomer(page);
    await seed(page, () => { const d = DDO.add(M, 'domain', { n: 'Money', an: 'Amt', cn: 'amt', t: 'DECIMAL(8,2)', nn: true }); M.e[0].a[0].dom = d.id; });
    await dict(page); await stub(app, 'showMessageBox', { response: 0 }); await page.click('#explorer [data-dd^="domain:"]', { button: 'right' }); await page.locator('.menu .mi:has-text("Delete Domain(s)")').click();
    await until(page, () => M.domains.length === 0); assert.deepStrictEqual(await page.evaluate(() => [M.e[0].a[0].dom, M.e[0].a[0].t, M.e[0].a[0].nn]), [undefined, 'DECIMAL(8,2)', true]);
    await menu(page, '[data-ddn=udts]', 'New UserDatatype ...'); assert.strictEqual(await page.inputValue('#dd [data-dt-b=o]'), '', 'the base type starts empty'); await page.fill('#dd [data-d=n]', 'MoneyAmt'); await page.fill('#dd [data-dt-b=o]', 'DECIMAL'); await page.fill('#dd [data-dt-w=o]', '12'); await page.fill('#dd [data-dt-s=o]', '2'); await ddOk(page);
    assert.deepStrictEqual(await page.evaluate(() => [M.udts[0].t, M.udts[0].nn]), ['DECIMAL(12,2)', true], 'Allow Nulls is No by default');
    await page.evaluate(() => { sel = M.e[0].id; panel(); }); await page.click('#pn #ee-open'); await until(page, () => document.getElementById('ee').open); await page.click('#ee [data-et=attrs]'); await page.locator('#ee [data-ae]').first().click(); await until(page, () => document.getElementById('ae').open);
    await page.check('#ae [data-ap=t]').catch(() => {}); await page.fill('#ae [data-ap=t]', 'MoneyAmt'); await page.dispatchEvent('#ae [data-ap=t]', 'change'); await page.click('#ae-ok'); await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.strictEqual(await page.evaluate(() => type(M, M.e[0].a[0])), 'DECIMAL(12,2)'); assert.match(await page.evaluate(() => sql(M, 'sqlserver')), /CREATE TYPE MoneyAmt FROM decimal\(12,2\) NOT NULL/); await close(app);
  });

  test('naming: a template translates names; the Utility writes the physical names and leaves the logical names', async () => {
    const { app, page } = await launch(tmp());
    await addEmpty(page); await nameEntity(page, 'Order'); await addEmpty(page); await nameEntity(page, 'Customer');
    await cmd(page, 'nstEditor'); await until(page, () => document.getElementById('dd').open); assert.deepStrictEqual(await page.locator('#dd-tabs button').allTextContents(), ['Name', 'Logical', 'Physical', 'Mapping', 'Custom Property Bindings', 'Binding Information']);
    assert.strictEqual(await page.locator('#dd-ok').isDisabled(), true, 'no default name'); await page.fill('#dd [data-d=n]', 'Std NST');
    await page.click('#dd [data-dt=Logical]'); assert.deepStrictEqual(await page.locator('#dd tr td:first-child').allTextContents(), ['Entity', 'Attribute', 'View', 'Key', 'Relationship']); assert.strictEqual(await page.inputValue('#dd [data-nr="logical.Attribute.max"]'), '128');
    await page.click('#dd [data-dt=Physical]'); assert.deepStrictEqual(await page.locator('#dd [data-nr="physical.Table.case"] option').allTextContents(), ['[none]', 'UPPER', 'lower', 'UpperCamel', 'lowerCamel']); await page.selectOption('#dd [data-nr="physical.Table.case"]', 'UPPER'); await page.fill('#dd [data-nr="physical.Table.pre"]', 'TB_');
    await page.click('#dd [data-dt=Mapping]'); for (const [l, p] of [['Customer', 'CUST'], ['Order', 'ORD']]) { await page.click('#dd [data-abadd]'); const n = (await page.locator('#dd [data-ab$=".l"]').count()) - 1; await page.fill(`#dd [data-ab="${n}.l"]`, l); await page.fill(`#dd [data-ab="${n}.p"]`, p); }
    assert.deepStrictEqual(await page.locator('#dd [data-ab$=".pri"]').evaluateAll(l => l.map(s => s.value)), ['primary', 'primary']); await ddOk(page);
    await cmd(page, 'modelOptions'); await until(page, () => document.getElementById('dd').open); await page.click('#dd [data-dt="Name Handling"]');
    assert.deepStrictEqual(await page.evaluate(() => ['ent:partial', 'attr:none'].map(k => document.querySelector(`#dd [data-mo="${k}"]`).checked)), [true, true], 'Entity/Table Partial, Attribute/Column No Synchronization by default'); assert.strictEqual(await page.locator('#dd [data-mo=unify]').isChecked(), false, 'Allow unification is off');
    await page.selectOption('#dd [data-mo=nst]', { label: 'Std NST' }); await ddOk(page); assert.strictEqual(await page.evaluate(() => M.nameHandling.nst === M.nsts[0].id), true);
    await cmd(page, 'nstUtility'); await until(page, () => document.getElementById('dd').open); assert.strictEqual(await page.inputValue('#dd [data-nsu=tpl]'), '', 'the template combo starts empty'); await page.selectOption('#dd [data-nsu=tpl]', { label: 'Std NST' }); await page.check('#dd [data-nsu="src:logical"]');
    await page.click('#dd [data-dt=Output]'); assert.strictEqual(await page.locator('#dd [data-nsu=run]').isDisabled(), true, 'Run Translation waits for a ticked object'); await page.locator('#dd [data-nsu^="tick:Entity"]').first().check(); await page.click('#dd [data-nsu=run]');
    const tr = (await page.locator('#dd [data-tr]').allTextContents()).filter(Boolean); assert.strictEqual(tr.length, 1, 'only the ticked object is translated'); assert.match(tr[0], /^TB_(ORD|CUST)$/); await ddOk(page);
    const r = await page.evaluate(() => M.e.map(e => [e.n, e.pn])); assert.ok(r.some(([n, p]) => n === 'Customer' && p === 'TB_CUST' || n === 'Order' && p === 'TB_ORD'), JSON.stringify(r)); assert.deepStrictEqual(r.map(x => x[0]).sort(), ['Customer', 'Order'], 'the logical names are untouched');
    assert.strictEqual(await page.evaluate(() => validate(M)), null); await close(app);
  });
};
