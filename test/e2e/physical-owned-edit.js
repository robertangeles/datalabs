// Browser tests: stage 3, EDITING an independent physical model (model.js mountOwned, ddl.js ownedEdit). It is edited through the same editors as any model; the logical model is never touched.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { sample, clone, mutations } = require('../fixtures'), ddlm = require('../../ddl.js');
const { launch, tmp, until, cmd, stub, editEntity, editRelationship, addKey, addE, toast } = require('../helpers');

const E = (id, n, x, y, cols = []) => ({ id, n, x, y, a: [{ id: id + '_k', n: n + ' Id', t: 'CHAR(10)', pk: true }, ...cols.map(c => ({ id: id + '_' + c.replace(/\W/g, ''), n: c, t: 'CHAR(10)', pk: false }))] });
const MODEL = () => ({ v: 2, target: 'postgres', views: [], r: [], e: [E('cu', 'Customer', 40, 40, ['Email', 'Phone']), E('or', 'Order', 300, 40, ['Total']), E('pr', 'Product', 40, 220), E('li', 'Order Line', 300, 220)] });
const answer = (app, yes) => app.evaluate(({ dialog }, y) => { globalThis.__asked = []; dialog.showMessageBox = async (w, o) => { globalThis.__asked.push(o.message); return { response: y ? 0 : 1 }; }; }, yes);
const toLevel = async (page, v) => { await page.evaluate(x => { const el = document.getElementById('viewmode'); el.value = x; el.dispatchEvent(new Event('change')); fit(); }, v); await until(page, x => VIEW === x, v); };
// the independent physical model on screen (physical level), made from the sample above
const setup = async page => {
  await page.evaluate(m => { load(m, null, true); addRel(M, 'cu', 'or'); addRel(M, 'or', 'li', { ident: true }); addRel(M, 'pr', 'li', { ident: true }); commit(); }, MODEL());
  await toLevel(page, 'physical'); await page.evaluate(() => CMDS.makeIndependent()); await until(page, () => isOwned(M));
};
const logical = page => page.evaluate(() => { const R = rootOf(M); return JSON.stringify({ e: R.e, r: R.r, sc: R.sc, diagrams: R.diagrams }); }); // the logical model's own lists
const owned = page => page.evaluate(() => { const R = rootOf(M); return JSON.parse(JSON.stringify(R.physical.find(p => p.id === R.pm).owned)); });
const sql = page => page.evaluate(() => sql(M, 'postgres'));
const hdr = (page, n) => page.locator('#cv g[data-e]').filter({ has: page.locator('text.t', { hasText: new RegExp(`^${n}$`) }) }).locator('.hd');
const pick = async (page, n) => { await hdr(page, n).click({ position: { x: 6, y: 6 } }); };
const histN = page => page.evaluate(() => hi);
const state = (page, c) => page.evaluate(x => { const b = document.querySelector(`#bar [data-cmd=${x}]`); return { off: b.disabled, tip: b.title }; }, c);

module.exports = test => {
  test('pe1: the Table Editor edits an independent physical model: rename, add and drop columns, change a type, add an index; one undo step each; the logical model is untouched', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await answer(app, true); await setup(page);
    const L0 = await logical(page), sql0 = await sql(page); assert.ok(sql0.includes('"Customer"') || sql0.includes('customer'), sql0.slice(0, 80));
    // open the editor on a table of the independent model and edit it as one edits any table
    await pick(page, 'Customer'); const h0 = await histN(page);
    await editEntity(page, 'general', async () => { await page.fill('#ee [data-p=n]', 'Client'); await page.fill('#ee [data-p=pn]', 'client_t'); });
    assert.strictEqual(await histN(page), h0 + 1, 'one undo step'); assert.strictEqual(await logical(page), L0, 'the logical model is untouched');
    assert.ok((await sql(page)).includes('CREATE TABLE client_t(') && !(await sql(page)).includes('CREATE TABLE "Customer"'), 'the script has the new table name');
    await editEntity(page, 'attrs', async () => {
      await page.click('#ee [data-nattr]'); const row = page.locator('#ee tr.attr.sel'); await row.locator('[data-k=pn]').fill('region_code'); await row.locator('[data-k=pt]').fill('varchar(8)');
      await page.locator('#ee tr.attr').nth(2).locator('[data-k=pt]').fill('varchar(320)'); // Email: a physical type (the new column went in after the selected first row)
    });
    const s1 = await sql(page); assert.match(s1, /region_code\s+varchar\(8\)/); assert.match(s1, /varchar\(320\)/);
    const o1 = await owned(page); const cl = o1.entities.find(e => e.n === 'Client'); assert.ok(cl && cl.sourceId === 'cu' && cl.a.find(a => a.n === 'region_code').sourceId === null, 'the new column exists only here: source null');
    // delete a column (the editor asks, answer yes through the message-box stub is not used: the app has its own dialog)
    await editEntity(page, 'attrs', async () => { await page.locator('#ee tr.attr').nth(3).locator('[data-arem]').click(); await page.click('#reldel-yes'); });
    assert.ok(!(await sql(page)).includes('Phone'), 'the dropped column is gone from the script');
    // an index
    await editEntity(page, 'idx', async () => { await page.click('#ee [data-ladd=ix]'); await page.locator('#ee [data-l=idx][data-k=n]').last().fill('ix_client_email'); await page.locator('#ee input[data-c]').first().check(); });
    assert.match(await sql(page), /CREATE INDEX ix_client_email|ix_client_email/);
    assert.strictEqual(await logical(page), L0, 'the logical model never changed');
    // undo walks them back one at a time, redo forward
    const h1 = await histN(page); await cmd(page, 'undo'); assert.ok(!(await sql(page)).includes('ix_client_email'), 'undo: the index is gone'); await cmd(page, 'undo'); assert.ok((await sql(page)).includes('Phone'), 'undo: the column is back');
    await cmd(page, 'redo'); await cmd(page, 'redo'); assert.ok((await sql(page)).includes('ix_client_email') && !(await sql(page)).includes('Phone')); assert.strictEqual(await histN(page), h1);
    assert.ok(await page.evaluate(() => isMounted(M) && isOwned(M)), 'still the working model after undo and redo');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('pe2: add a physical-only table and a relationship, delete a table, edit a foreign key and a key: numbers come from the model\'s own counters, frozen names stay, every edit is one undo step', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await answer(app, true); await setup(page);
    const L0 = await logical(page), c0 = (await owned(page)).counters, h0 = await histN(page), frozen = (await owned(page)).rels.map(r => r.cname);
    assert.ok(frozen.every(Boolean), 'a foreign key name is frozen at Make Independent');
    // a new table: Design > Entity on the physical diagram, then its name
    await addE(page); const h1 = await histN(page); await editEntity(page, 'general', async () => { await page.fill('#ee [data-p=n]', 'Audit Log'); });
    assert.strictEqual(await histN(page), h1 + 1, 'naming it is one undo step, as in any model');
    let o = await owned(page); const au = o.entities.find(e => e.n === 'Audit Log'); assert.ok(au && au.sourceId === null && au.no === c0.e + 1 && o.counters.e === c0.e + 1, 'its number comes from this model\'s counter: ' + JSON.stringify([au && au.no, c0.e, o.counters]));
    assert.strictEqual(await logical(page), L0, 'the logical model has no new table');
    // a relationship from Order to it, drawn with the relationship tool; the foreign key column appears in the new table only
    await page.evaluate(([p, c]) => { const r = addRel(M, p, c, { ident: false }); sel = r.id; commit(); panel(); draw(); }, [(await owned(page)).entities.find(e => e.n === 'Order').id, au.id]);
    o = await owned(page); const nr = o.rels.find(r => r.c === au.id); assert.ok(nr && nr.no === c0.r + 1 && !nr.cname, 'a new relationship: number from the counter, name generated at script time'); assert.ok(o.entities.find(e => e.id === au.id).a.some(a => a.fk && a.n === 'Order Id'), 'the foreign key column was added to the new table');
    assert.match(await sql(page), new RegExp('RefOrder' + nr.no), 'the generated constraint name');
    // the relationship editor: constraint name and existence of an existing, frozen foreign key
    const first = o.rels[0]; await page.evaluate(id => { sel = id; panel(); }, first.id);
    await editRelationship(page, 'name', async () => { await page.fill('#re [data-rp=cname]', 'fk_by_user'); });
    assert.match(await sql(page), /fk_by_user/); assert.ok(!(await sql(page)).includes(first.cname), 'the renamed constraint replaces the frozen one');
    assert.deepStrictEqual((await owned(page)).rels.filter(r => r.id !== first.id && frozen.includes(r.cname)).length, frozen.length - 1, 'the other frozen names are exactly as they were');
    // a key: an alternate key on Order through the Keys tab
    await pick(page, 'Order'); await editEntity(page, 'keys', async () => { await addKey(page, { n: 'ak_total', cols: ['Total'] }); });
    assert.ok((await owned(page)).entities.find(e => e.n === 'Order').ak.some(k => k.n === 'ak_total'), 'an alternate key on the independent table');
    // a default and a datatype on a column, through the attribute editor
    await editEntity(page, 'attrs', async () => { const row = page.locator('#ee tr.attr').nth(1); await row.locator('[data-ae]').click(); await until(page, () => document.getElementById('ae').open); await page.click('#ae [data-aet="Default Value"]'); await page.locator('#ae [data-ap="def"]').fill("'x'"); await page.click('#ae-ok'); });
    assert.match(await sql(page), /DEFAULT 'x'/, 'a default');
    // delete a table (the middle of the chain): its relationships go, and the column that copied its key
    await pick(page, 'Product'); await page.keyboard.press('Delete'); await until(page, () => document.getElementById('reldel').open); await page.click('#reldel-yes'); await until(page, () => !document.getElementById('reldel').open);
    o = await owned(page); assert.ok(!o.entities.some(e => e.n === 'Product') && !o.rels.some(r => !o.entities.some(e => e.id === r.p) || !o.entities.some(e => e.id === r.c)), 'the table and its relationship are gone'); assert.ok(!(await sql(page)).includes('"Product"'));
    assert.strictEqual(await logical(page), L0, 'the logical model never changed');
    // undo all the way back to Make Independent, then redo: every step is one
    const hN = await histN(page); for (let i = hN; i > h0; i--) await cmd(page, 'undo'); assert.strictEqual(await logical(page), L0); assert.ok((await owned(page)).entities.length === 4 && !(await sql(page)).includes('fk_by_user'), 'undone to where it began');
    for (let i = h0; i < hN; i++) await cmd(page, 'redo'); assert.ok(!(await sql(page)).includes('"Product"') && (await sql(page)).includes('fk_by_user') && (await sql(page)).includes("DEFAULT 'x'"), 'redone');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('pe3: save, reopen and the other level: edits survive, the logical level edits on its own, and two windows show each level correctly', async () => {
    const dir = tmp(), file = path.join(dir, 'm.erm'), { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await answer(app, true); await setup(page);
    await pick(page, 'Customer'); await editEntity(page, 'general', async () => { await page.fill('#ee [data-p=n]', 'Client'); await page.fill('#ee [data-p=pn]', 'client_t'); });
    const sql1 = await sql(page);
    // the logical level: its own table, edited without touching the independent one
    await toLevel(page, 'logical'); assert.ok(await page.evaluate(() => !isMounted(M) && M.e.some(e => e.n === 'Customer')), 'the logical level shows the logical model');
    await page.evaluate(() => { const e = M.e.find(x => x.n === 'Customer'); e.n = 'Buyer'; e.a.push({ id: 'cx1', n: 'Nick', t: 'CHAR(10)', pk: false }); commit(); });
    assert.strictEqual(await sql(page), sql1, 'the independent model\'s script is unchanged by the logical edit');
    // two windows: the second shows the logical level while the first shows the independent physical model
    await toLevel(page, 'physical'); await page.evaluate(() => setPaneLayout('tileV')); await page.evaluate(() => { PANES[1].level = 'logical'; PANES[1].seen = true; paneHeader(); draw(); });
    const t0 = await page.locator('#cv g[data-e] text.t').allTextContents(), t1 = await page.locator('#cv2 g[data-e] text.t').allTextContents();
    assert.ok(t0.includes('client_t') && !t0.includes('Buyer'), 'the first window: the independent physical model: ' + t0); assert.ok(t1.includes('Buyer') && !t1.includes('client_t'), 'the second window: the logical model: ' + t1);
    await page.evaluate(() => { const e = M.e.find(x => x.n === 'Client'); e.n = 'Client2'; e.pn = 'client_two'; commit(); }); const t2 = await page.locator('#cv2 g[data-e] text.t').allTextContents(), t3 = await page.locator('#cv g[data-e] text.t').allTextContents(); assert.ok(t2.includes('Buyer') && !t2.includes('Client2') && !t2.includes('client_two'), 'an edit in one window is not in the other: ' + t2); assert.ok(t3.includes('client_two'), 'but it is in its own: ' + t3);
    await page.evaluate(() => setPaneLayout('single'));
    await stub(app, 'showSaveDialog', { canceled: false, filePath: file }); await page.keyboard.press('Control+s'); await until(page, () => !document.title.includes('*'));
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')); assert.ok(saved.e.some(e => e.n === 'Buyer') && !saved.e.some(e => e.n === 'Client2'), 'the file holds the logical lists as the logical level has them'); assert.ok(saved.physical[0].owned.entities.some(e => e.n === 'Client2'), 'and the independent model its edits');
    await cmd(page, 'new'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] }); await cmd(page, 'open'); await until(page, () => rootOf(M).e.some(e => e.n === 'Buyer'));
    assert.ok(await page.evaluate(() => isOwned(M) && isMounted(M) && M.e.some(e => e.n === 'Client2')), 'reopened: independent, with its edits, and the physical level shows them');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('pe4: capacity inputs belong to the independent table; Generate Reports and Compare read the independent tables; a bad edit is refused and changes nothing', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await answer(app, true); await setup(page);
    await pick(page, 'Customer'); await editEntity(page, 'general', async () => { await page.fill('#ee [data-p=n]', 'Client'); await page.fill('#ee [data-p=pn]', 'client_t'); });
    // Capacity Planning: the inputs are live and write to the independent table only
    await page.evaluate(() => CMDS.capacity()); await until(page, () => document.getElementById('cp').open); await page.fill('#cp [data-cpf=rows]', '5000'); await page.dispatchEvent('#cp [data-cpf=rows]', 'change');
    await until(page, async () => true); assert.strictEqual(await page.evaluate(() => rootOf(M).physical[0].owned.entities.find(e => e.n === 'Client').cap.rows), 5000, 'e.cap lives on the independent table'); assert.ok(await page.evaluate(() => !rootOf(M).e.some(e => e.cap)), 'the logical entities have none');
    await page.evaluate(() => document.getElementById('cp').close());
    // Generate Reports (physical sections): the independent tables
    const html = await page.evaluate(() => RP.buildReport(M, { phys: true })); assert.ok(html.includes('client_t'), 'the physical report'); assert.ok(!html.includes('>Customer<'), 'and not the logical table');
    const tree = await page.evaluate(() => JSON.stringify(RP.objectTree(M).diagram[0].kids[1])); assert.ok(tree.includes('client_t') && !tree.includes('customer'), 'the report wizard\'s physical object tree: ' + tree.slice(0, 120));
    // a bad edit: refused with a message, the model is exactly as it was and undo history did not grow
    const before = await page.evaluate(() => JSON.stringify(rootOf(M))), h = await histN(page);
    await page.evaluate(() => { M.e[0].a[1].def = '1); DROP TABLE x; --'; commit(); }); await until(page, () => !document.getElementById('toast').hidden); assert.match(await toast(page), /Not applied|unsafe/i);
    assert.strictEqual(await page.evaluate(() => JSON.stringify(rootOf(M))), before, 'unchanged'); assert.strictEqual(await histN(page), h);
    await page.evaluate(() => { M.e[0].a[1].n = 'a\nb'; commit(); }); assert.strictEqual(await page.evaluate(() => JSON.stringify(rootOf(M))), before, 'a name with a line break is refused too');
    assert.ok(await page.evaluate(() => isMounted(M)), 'and it is still the working model');
    // hostile text typed into the editors stays text: the table is named with markup and SQL
    await pick(page, 'Order'); await editEntity(page, 'general', async () => { await page.fill('#ee [data-p=n]', '<img src=x onerror=alert(1)>'); await page.fill('#ee [data-p=pn]', 'x"; DROP TABLE t; --'); });
    assert.ok(!(await page.evaluate(() => document.getElementById('cv').innerHTML.includes('<img src=x'))), 'the diagram escapes it'); assert.ok((await sql(page)).includes('"x""; DROP TABLE t; --"'), 'the script quotes it as one name');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('pe5: Compare and Merge into the active independent model writes to its own tables, in one undo step, and never to the logical model', async () => {
    const A = sample(), B = clone(A), mut = n => mutations.find(x => x[0] === n)[1]; for (const n of ['add nullable column', 'add table with FK and index', 'drop table']) mut(n)(B);
    const SQL = await require('sql.js')(), db = new SQL.Database(); db.exec(ddlm.sql(B, 'sqlite')); const file = path.join(tmp(), 'src.db'); fs.writeFileSync(file, Buffer.from(db.export()));
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await page.evaluate(m => { load(m, null, true); }, A); await toLevel(page, 'physical'); await answer(app, true); await page.evaluate(() => CMDS.makeIndependent()); await until(page, () => isOwned(M));
    const L0 = await logical(page), names0 = (await owned(page)).entities.map(e => e.n).sort(), h0 = await histN(page);
    await cmd(page, 'compare'); await until(page, () => document.getElementById('cw').open); await page.check('#cw-body input[value=live]'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
    await page.click('#cw-next'); await until(page, () => cw.page !== 'target' || document.getElementById('cw-err').textContent.length > 0);
    for (let i = 0; i < 3 && (await page.evaluate(() => cw.page !== 'results')); i++) { if (await page.evaluate(() => cw.page === 'model')) await page.check('#cw-body input[name=cw-model]'); await page.click('#cw-next'); await new Promise(r => setTimeout(r, 150)); }
    await until(page, () => cw.page === 'results'); const kinds = await page.evaluate(() => cw.rows.map(r => r.kind)); assert.ok(kinds.includes('add-table') && kinds.includes('drop-table'), 'the comparison reads the independent tables: ' + kinds);
    await page.selectOption('#cw-setall', 'toCurrent'); await page.click('#cw-finish'); await until(page, () => !document.getElementById('cw').open);
    assert.strictEqual(await histN(page), h0 + 1, 'one undo step'); assert.strictEqual(await logical(page), L0, 'the logical lists are as they were'); assert.ok(await page.evaluate(() => isMounted(M) && validate(M) === null));
    const o = await owned(page), after = o.entities.map(e => e.n).sort(); assert.ok(after.includes('Review') && JSON.stringify(after) !== JSON.stringify(names0), 'the independent tables changed: ' + after);
    await cmd(page, 'undo'); assert.deepStrictEqual((await owned(page)).entities.map(e => e.n).sort(), names0, 'and undo puts them back'); assert.ok(!(await owned(page)).entities.some(e => e.n === 'Review'));
    assert.strictEqual(await logical(page), L0);
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('pe6: sub models and entity groups of an independent model are its own; hostile constraint names and defaults stay inert', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await answer(app, true); await setup(page);
    const L0 = await logical(page);
    // the policy: sub models, drawing objects and business data objects are copied when it is made independent and are then edited in it; the logical model's are not touched
    assert.ok(!(await state(page, 'smCreate')).off && !(await state(page, 'bdos')).off, 'the sub model and entity group commands are live');
    await page.evaluate(() => { const ids = M.e.slice(0, 2).map(e => e.id); createSubmodel(M, 'Orders area', ids); (M.bdo = M.bdo || []).push({ id: uid(), n: 'Sales BDO', ents: ids, root: ids[0] }); commit(); });
    let o = await owned(page); assert.ok((o.diagrams || []).some(d => d.n === 'Orders area') && (o.bdo || []).some(b => b.n === 'Sales BDO'), 'both are in the independent model');
    assert.strictEqual(await logical(page), L0, 'and not in the logical one'); assert.ok(await page.evaluate(() => !(rootOf(M).bdo || []).length && !(rootOf(M).diagrams || []).length));
    await cmd(page, 'undo'); o = await owned(page); assert.ok(!(o.diagrams || []).length && !(o.bdo || []).length, 'one undo step takes both back');
    // data lineage and concepts are the logical model's: not offered here, and a lineage list written here is refused rather than dropped
    for (const c of ['lineage', 'createDataFlow', 'dnRollup', 'procs']) { const s = await state(page, c); assert.ok(s.off && /logical model/.test(s.tip), `${c} is grey with the reason: ${s.tip}`); }
    { const b = await histN(page); await page.evaluate(() => { M.flows = [{ id: 'f1', from: { e: M.e[0].id }, to: { e: M.e[1].id } }]; commit(); }); await until(page, () => !document.getElementById('toast').hidden); assert.match(await toast(page), /belong to the logical model/); assert.strictEqual(await histN(page), b); assert.ok(await page.evaluate(() => !M.flows && !rootOf(M).flows), 'nothing was kept'); }
    // a constraint name typed into the relationship editor, an index name and a default: text, never a statement
    const rel = (await owned(page)).rels[0], evil = 'fk"; DROP TABLE t; --';
    await page.evaluate(id => { sel = id; panel(); }, rel.id); await editRelationship(page, 'name', async () => { await page.fill('#re [data-rp=cname]', evil); });
    let s = await sql(page); assert.ok(!/^DROP TABLE t;/m.test(s) && !/;\s*DROP TABLE t/.test(s.replace(/"fk""; DROP TABLE t; --"/g, '')), 'the constraint name is quoted as one name: ' + s.split('\n').filter(l => /DROP/.test(l)).join('|'));
    await pick(page, 'Order'); await editEntity(page, 'idx', async () => { await page.click('#ee [data-ladd=ix]'); await page.locator('#ee [data-l=idx][data-k=n]').last().fill('ix"; DROP TABLE t; --'); await page.locator('#ee input[data-c]').first().check(); });
    s = await sql(page); assert.ok(!/^DROP TABLE t;/m.test(s), 'an index name is one name too');
    const before = await page.evaluate(() => JSON.stringify(rootOf(M)));
    await page.click('#pn #ee-open'); await until(page, () => document.getElementById('ee').open); await page.click('#ee [data-et=attrs]'); await page.locator('#ee tr.attr').nth(1).locator('[data-ae]').click(); await until(page, () => document.getElementById('ae').open); await page.click('#ae [data-aet="Default Value"]'); await page.locator('#ae [data-ap="def"]').fill('1); DROP TABLE x; --'); await page.click('#ae-ok'); await page.click('#ee-ok');
    await page.waitForTimeout(200); assert.strictEqual(await page.evaluate(() => JSON.stringify(rootOf(M))), before, 'a raw default that is a statement of its own is refused and nothing changes'); assert.ok(await page.evaluate(() => document.getElementById('ee').open), 'the editor stays open with the message'); assert.match(await page.locator('#ee-err').textContent(), /\S/);
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('pe7: two independent models of one file: the Physical Models dialog switches between them, each edits its own tables', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await answer(app, true); await setup(page);
    const A = await page.evaluate(() => M.pm);
    await pick(page, 'Customer'); await editEntity(page, 'general', async () => { await page.fill('#ee [data-p=pn]', 'a_customer'); });
    // a second physical model starts from the logical model (derived), then becomes independent too
    await page.evaluate(() => CMDS.physicalModels()); await until(page, () => document.getElementById('pm').open); await page.click('#pm-add'); await until(page, () => rootOf(M).physical.length === 2);
    const B = await page.evaluate(() => rootOf(M).physical[1].id); assert.ok(await page.evaluate(() => !rootOf(M).physical[1].owned), 'a new physical model is derived');
    await page.click('#pm-own'); await until(page, () => rootOf(M).physical[1].owned); assert.ok(await page.evaluate(() => { const R = rootOf(M); return R.physical[1].owned.entities.some(e => e.n === 'Customer') && !R.physical[1].owned.entities.some(e => e.pn === 'a_customer'); }), 'it starts from the logical model, not from the other independent one');
    await page.click('#pm-act'); await until(page, b => M.pm === b && isMounted(M) && mountedId(M) === b, B); assert.ok(await page.evaluate(() => M.e.some(e => e.n === 'Customer' && !e.pn)), 'the second independent model is on screen');
    await page.evaluate(() => { document.getElementById('pm').open && document.getElementById('pm').close(); });
    await pick(page, 'Order'); await editEntity(page, 'general', async () => { await page.fill('#ee [data-p=pn]', 'b_order'); });
    const names = async id => page.evaluate(i => rootOf(M).physical.find(p => p.id === i).owned.entities.map(e => e.pn || e.n), id);
    assert.ok((await names(B)).includes('b_order') && !(await names(A)).includes('b_order') && (await names(A)).includes('a_customer') && !(await names(B)).includes('a_customer'), 'each independent model has its own edits');
    // back to the first through the model drop-down
    await page.evaluate(a => { const s = document.getElementById('pmodel'); s.value = a; s.dispatchEvent(new Event('change')); }, A); await until(page, a => M.pm === a && mountedId(M) === a, A);
    assert.ok(await page.evaluate(() => M.e.some(e => e.pn === 'a_customer')), 'the first one is on screen again'); assert.ok(await page.evaluate(() => rootOf(M).e.every(e => !e.pn)), 'the logical model has no physical names');
    assert.ok(await page.evaluate(() => validate(rootOf(M)) === null));
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
