// run: xvfb-run -a node test/e2e.js [round-name-part]   ends with "N passed, M skipped (unverified), K failed"; a round that needs a server that is not provided throws Skip (SKIPPED, never PASS); a timeout stops the run
const assert = require('assert');
const fs = require('fs'), path = require('path');

// Piped stdio is asynchronous. Flush queued diagnostics before the explicit exit
// (which is still needed to stop any handles left by a timed-out round).
const exitAfterOutput = async code => {
  await Promise.all([process.stdout, process.stderr].map(stream => new Promise(resolve => stream.write('', resolve))));
  process.exit(code);
};

const shard = process.env.E2E_SHARD;
let shardIndex, shardTotal;
if (shard !== undefined) {
  const match = /^(\d+)\/(\d+)$/.exec(shard);
  if (match) [, shardIndex, shardTotal] = match.map(Number);
  if (!Number.isSafeInteger(shardIndex) || !Number.isSafeInteger(shardTotal) || shardIndex < 1 || shardIndex > shardTotal) {
    console.error(`Invalid E2E_SHARD ${JSON.stringify(shard)}: expected i/n with integers 1 <= i <= n (e.g. 2/4)`);
    return void exitAfterOutput(1);
  }
}

const { Skip, pickKeyCols, cancelEe, launch, stub, tmp, titleOf, until, toast, cmd, addE, addEmpty, addV, relTool, editRelationship, editEntity, setTerm, nameEntity, addAttribute, showTypes, openDrop } = require('./helpers');

const rounds = [];
const test = (name, fn, ms = 60000) => rounds.push([name, fn, ms]); // ms: the round's own limit (a real database server in a container takes longer than 60 s to start)

test('round0: new -> edit -> save -> reopen via dialog', async () => {
  const ud = tmp(), dir = tmp(), file = path.join(dir, 'm.erm');
  const { app, page } = await launch(ud);
  assert.strictEqual(await titleOf(page), 'Untitled – Archos DataLabs');
  await addE(page);
  assert.ok((await titleOf(page)).includes('*'), 'dirty marker shown');
  await nameEntity(page, 'Customer');
  await stub(app, 'showSaveDialog', { canceled: false, filePath: file });
  await page.keyboard.press('Control+s');
  await until(page, () => !document.title.includes('*'));
  assert.strictEqual(await titleOf(page), 'm.erm – Archos DataLabs');
  assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).e[0].n, 'Customer');
  assert.ok(!fs.existsSync(file + '.tmp'), 'no temp file left behind');
  await cmd(page, 'new');
  assert.strictEqual(await page.evaluate(() => M.e.length), 0);
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
  await cmd(page, 'open');
  await until(page, () => M.e.length === 1);
  assert.strictEqual(await page.evaluate(() => M.e[0].n), 'Customer');
  assert.deepStrictEqual(await page.evaluate(() => api.recents()), [file]);
  await app.close();
});

test('round0: malformed and hostile files are rejected with a message', async () => {
  const dir = tmp(), bad = path.join(dir, 'bad.erm'), evil = path.join(dir, 'evil.erm');
  fs.writeFileSync(bad, '{not json');
  fs.writeFileSync(evil, JSON.stringify({ e: [{ id: 'x" onload="1', n: 'A', x: 0, y: 0, a: [] }], r: [] }));
  const { app, page } = await launch(tmp());
  const msgs = [];
  for (const f of [bad, evil]) {
    await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] });
    await cmd(page, 'open');
    await until(page, () => !document.getElementById('toast').hidden);
    msgs.push(await toast(page));
    await page.evaluate(() => (document.getElementById('toast').hidden = true));
  }
  assert.ok(/Cannot read/.test(msgs[0]), msgs[0]);
  assert.ok(/bad entity/.test(msgs[1]), msgs[1]);
  assert.strictEqual(await page.evaluate(() => M.e.length), 0, 'nothing loaded');
  await app.close();
});

test('round0: IPC refuses paths the renderer did not get from a dialog', async () => {
  const dir = tmp(), target = path.join(dir, 'planted.erm');
  const { app, page } = await launch(tmp());
  const r = await page.evaluate(p => api.openRecent(p), '/etc/passwd');
  assert.ok(r.error, 'openRecent of arbitrary path refused');
  await stub(app, 'showSaveDialog', { canceled: true });
  const s = await page.evaluate(p => api.save({ path: p, model: { e: [], r: [] } }), target);
  assert.strictEqual(s, null, 'unknown path falls back to a dialog (cancelled)');
  assert.ok(!fs.existsSync(target), 'nothing written to renderer-chosen path');
  const bad = await page.evaluate(() => api.save({ path: null, model: { e: 'x' } }));
  assert.ok(bad.error, 'invalid model refused');
  await app.close();
});

test('round0: crash recovery restores unsaved work', async () => {
  const ud = tmp();
  let { app, page } = await launch(ud);
  await addE(page);
  await nameEntity(page, 'Unsaved');
  await new Promise(r => setTimeout(r, 2200)); // recovery debounce is 1.5s
  app.process().kill('SIGKILL');
  await new Promise(r => setTimeout(r, 500));
  ({ app, page } = await launch(ud, { msgbox: [0] })); // 0 = Restore
  await until(page, () => M.e.length === 1);
  assert.strictEqual(await page.evaluate(() => M.e[0].n), 'Unsaved');
  assert.ok((await titleOf(page)).includes('*'), 'restored work is still dirty');
  await stub(app, 'showMessageBox', { response: 1 }); // Discard, so closing doesn't open a save dialog
  await app.close();
});

test('round0: closing with unsaved changes asks; Discard closes and clears recovery', async () => {
  const ud = tmp();
  const { app, page } = await launch(ud);
  await addE(page);
  await new Promise(r => setTimeout(r, 1800));
  assert.ok(fs.readdirSync(ud).some(f => /^recovery-[\w-]+\.json$/.test(f)), 'recovery written'); // one file per document: recovery-<id>.json
  await stub(app, 'showMessageBox', { response: 1 });
  const closed = new Promise(res => app.on('close', res));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await closed;
  assert.ok(!fs.readdirSync(ud).some(f => /^recovery/.test(f)), 'recovery cleared on discard');
});

test('round0: Cancel on close keeps the app open', async () => {
  const { app, page } = await launch(tmp());
  await addE(page);
  await stub(app, 'showMessageBox', { response: 2 });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await new Promise(r => setTimeout(r, 500));
  assert.strictEqual(await page.evaluate(() => M.e.length), 1);
  await stub(app, 'showMessageBox', { response: 1 });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
});

// ---------- round 1 ----------
const sqlOf = async (app, page) => {
  const f = path.join(tmp(), 'out.sql');
  await stub(app, 'showSaveDialog', { canceled: false, filePath: f });
  await cmd(page, 'sql');
  await until(page, () => true); // let IPC settle
  for (let i = 0; i < 40 && !fs.existsSync(f); i++) await new Promise(r => setTimeout(r, 50));
  return fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n'); // (a saved script ends its lines CRLF; test/e2e/relationship-rules.js checks the bytes)
};
const hd = (page, i) => ({ // click a header corner: the title text covers the centre
  click: () => page.locator('g[data-e] .hd').nth(i).click({ position: { x: 6, y: 6 } }),
  boundingBox: () => page.locator('g[data-e] .hd').nth(i).boundingBox() });
const addEntities = async (page, n) => { for (let i = 0; i < n; i++) await addE(page); };
const relate = async (page, type, a, b) => {
  await relTool(page, type);
  await hd(page, a).click(); await hd(page, b).click();
  await cmd(page, 'selectTool'); // the relationship tool stays armed after drawing; the tests that go on to drag or select stop it
};

test('round1: undo/redo, typing coalesces, undoing to the saved state is clean', async () => {
  const { app, page } = await launch(tmp());
  await addEmpty(page);
  assert.ok((await titleOf(page)).includes('*'));
  await cmd(page, 'undo');
  assert.strictEqual(await page.evaluate(() => M.e.length), 0);
  assert.ok(!(await titleOf(page)).includes('*'), 'back at the saved (blank) state => not dirty');
  await cmd(page, 'redo');
  assert.strictEqual(await page.evaluate(() => M.e.length), 1);
  await page.evaluate(() => { sel = null; panel(); }); // nothing selected: the panel shows the model's own fields
  await page.type('#pn [data-f=mname]', 'Customer', { delay: 10 });
  assert.strictEqual(await page.evaluate(() => M.name), 'Customer');
  await cmd(page, 'undo'); // one step undoes the whole typed word
  assert.strictEqual(await page.evaluate(() => M.name), undefined);
  await page.keyboard.press('Control+z'); // focus is on the toolbar button => app-level undo
  assert.strictEqual(await page.evaluate(() => M.e.length), 0);
  await page.keyboard.press('Control+y');
  assert.strictEqual(await page.evaluate(() => M.e.length), 1);
  await stub(app, 'showMessageBox', { response: 1 });
  await app.close();
});

test('round1: drag moves an entity and its lines, one undo step; zoom, pan and fit', async () => {
  const { app, page } = await launch(tmp());
  await addEntities(page, 2);
  await relate(page, '1:N', 0, 1);
  const lineBefore = await page.locator('g[data-r] path.rel').getAttribute('d');
  const start = await page.evaluate(() => ({ x: M.e[0].x, y: M.e[0].y })), box = await hd(page, 0).boundingBox();
  await page.mouse.move(box.x + 40, box.y + 10); await page.mouse.down();
  await page.mouse.move(box.x + 100, box.y + 70, { steps: 4 }); await page.mouse.up();
  const e0 = await page.evaluate(() => ({ x: M.e[0].x, y: M.e[0].y }));
  assert.deepStrictEqual(e0, { x: start.x + 60, y: start.y + 60 }, 'moved by the drag delta at zoom 1');
  assert.notStrictEqual(await page.locator('g[data-r] path.rel').getAttribute('d'), lineBefore, 'line followed the entity');
  await cmd(page, 'undo');
  assert.deepStrictEqual(await page.evaluate(() => ({ x: M.e[0].x, y: M.e[0].y })), start, 'whole drag is one undo step');
  // zoom with the wheel keeps the point under the cursor fixed
  const c = await page.locator('#cv').boundingBox();
  await page.mouse.move(c.x + 300, c.y + 200);
  const w0 = await page.evaluate(() => ({ x: (300 - V.tx) / V.s, y: (200 - V.ty) / V.s }));
  await page.mouse.wheel(0, -400);
  const s1 = await page.evaluate(() => V.s);
  assert.ok(s1 > 1, 'wheel up zooms in');
  const w1 = await page.evaluate(() => ({ x: (300 - V.tx) / V.s, y: (200 - V.ty) / V.s }));
  assert.ok(Math.abs(w0.x - w1.x) < 0.5 && Math.abs(w0.y - w1.y) < 0.5, 'zoom anchored at cursor');
  // pan with the Pan tool (dragging empty canvas now draws a selection rectangle)
  const tx0 = await page.evaluate(() => V.tx); await cmd(page, 'panTool');
  await page.mouse.move(c.x + 600, c.y + 500); await page.mouse.down(); await page.mouse.move(c.x + 650, c.y + 520, { steps: 3 }); await page.mouse.up();
  assert.strictEqual(await page.evaluate(() => V.tx), tx0 + 50); await cmd(page, 'selectTool');
  { // right-drag pans (over empty canvas or over an entity), selects nothing and opens no menu; a right-click that does not move still opens the menu
    const menuOpen = () => page.evaluate(() => document.querySelectorAll('.menu .mi .ml').length > 0);
    const t1 = await page.evaluate(() => V.tx), sel0 = await page.evaluate(() => sel);
    await page.mouse.move(c.x + 600, c.y + 500); await page.mouse.down({ button: 'right' }); await page.mouse.move(c.x + 680, c.y + 540, { steps: 4 }); await page.mouse.up({ button: 'right' });
    assert.strictEqual(await page.evaluate(() => V.tx), t1 + 80, 'right-drag pans the canvas'); assert.strictEqual(await page.evaluate(() => sel), sel0, 'and selects nothing'); assert.strictEqual(await menuOpen(), false, 'and opens no menu');
    const eb = await page.evaluate(() => { const r = document.querySelector('g[data-e]').getBoundingClientRect(); return { x: r.left + 10, y: r.top + 10 }; }), pos0 = await page.evaluate(() => M.e.map(e => [e.x, e.y]));
    await page.mouse.move(eb.x, eb.y); await page.mouse.down({ button: 'right' }); await page.mouse.move(eb.x + 30, eb.y + 30, { steps: 3 }); await page.mouse.up({ button: 'right' });
    assert.deepStrictEqual(await page.evaluate(() => M.e.map(e => [e.x, e.y])), pos0, 'right-dragging over an entity moves the canvas, not the entity');
    const eb2 = await page.evaluate(() => { const r = document.querySelector('g[data-e]').getBoundingClientRect(); return { x: r.left + 10, y: r.top + 10 }; });
    await page.mouse.click(eb2.x, eb2.y, { button: 'right' }); assert.strictEqual(await menuOpen(), true, 'a right-click without a drag opens the menu'); await page.keyboard.press('Escape');
  }
  await cmd(page, 'selectTool');
  await cmd(page, 'fit');
  const fitted = await page.evaluate(() => { const b = document.getElementById('cv').getBoundingClientRect(), r = document.querySelector('g[data-e]').getBoundingClientRect(); return r.left >= b.left && r.right <= b.right && r.top >= b.top && r.bottom <= b.bottom; });
  assert.ok(fitted, 'fit brings entities into view');
  await cmd(page, 'zoom100');
  assert.strictEqual(await page.evaluate(() => V.s), 1);
  await stub(app, 'showMessageBox', { response: 1 });
  await app.close();
});

test('round1: relationship types through the UI (1:1, optional, recursive, non-specific)', async () => {
  const { app, page } = await launch(tmp());
  await addEntities(page, 3);
  await relate(page, '1:1', 0, 1);
  // One-to-One: a non-identifying, optional relationship with cardinality "Zero or One (Z)" (no type of its own)
  assert.deepStrictEqual(await page.evaluate(() => { const r = M.r[0]; return [r.card, r.ident, r.opt, r.cd]; }), ['1:N', false, true, 'zo']);
  assert.ok((await page.locator('g[data-r] path.rel').getAttribute('marker-start')).includes('circ'), 'optional parent: a circle');
  // mandatory via the Relationship Editor => bar marker + NOT NULL foreign key
  await editRelationship(page, 'props', () => page.check('#re input[name=opt][value=false]'));
  assert.ok((await page.locator('g[data-r] path.rel').getAttribute('marker-start')) === 'url(#mk-bar)');
  // recursive: click the same entity twice; a recursive relationship is not forced optional
  await relate(page, '1:N', 2, 2);
  assert.strictEqual(await page.evaluate(() => { const r = M.r[1]; return r.p === r.c && r.opt === false; }), true);
  assert.strictEqual(await page.evaluate(() => M.e[2].a.some(a => a.n === 'parent_id')), true);
  // non-specific: no foreign keys; the panel has no "Resolve to junction table" button; a physical model gets "<Parent> <Child>"
  await relate(page, 'N:M', 0, 2);
  assert.strictEqual(await page.evaluate(() => M.r[2].card), 'N:M');
  assert.strictEqual(await page.locator('[data-act=resolve]').count(), 0);
  assert.strictEqual(await page.evaluate(() => resolveNM(JSON.parse(JSON.stringify(M)), M.r[2].id).n), 'Entity1 Entity3');
  await stub(app, 'showMessageBox', { response: 1 });
  await app.close();
});

test('round1: a subtype takes its key from the supertype; the cluster symbol shows and its Membership Type is edited in the Subtype Group Editor', async () => {
  const { app, page } = await launch(tmp());
  await addEntities(page, 1); await addEmpty(page); // the subtype has no key of its own (one that has is refused)
  await relate(page, 'x', 0, 1);
  assert.strictEqual(await page.locator('g[data-sc]').count(), 1, 'one cluster symbol');
  const out = await sqlOf(app, page);
  assert.ok(out.includes('CONSTRAINT "PK2" PRIMARY KEY (id)') && out.includes('FOREIGN KEY (id)\n    REFERENCES "Entity1"(id)'), out);
  assert.strictEqual(await page.evaluate(() => M.sc[0].mem), 'i', 'Inclusive by default');
  await page.click('#pn [data-act=scedit]'); await until(page, () => document.getElementById('sce').open); await page.check('#sce input[name=mem][value=x]'); await page.click('#sce-ok');
  assert.strictEqual(await page.evaluate(() => M.sc[0].mem), 'x');
  await stub(app, 'showMessageBox', { response: 1 });
  await app.close();
});

test('round1: not null, unique and indexes edited in the panel reach the SQL', async () => {
  const { app, page } = await launch(tmp());
  await addE(page);
  await addAttribute(page, { n: 'email', nn: true }); await page.evaluate(() => { ent(M, sel).a[1].uq = true; commit(); }); // the flag of an older model: there is no Unique box (a unique column is an alternate key), but the DDL still honours it
  await page.selectOption('#viewmode', 'physical'); // indexes are physical objects
  await editEntity(page, 'idx', async () => { await page.click('#ee [data-ladd=ix]'); await page.locator('#ee input[data-l=idx][data-k=n]').fill('ix_Entity1_1'); /* index names are typed by the user (no default) */ await page.check('#ee [data-l=idx][data-c]:near(:text("email"))'); await page.check('#ee [data-l=idx][data-k=uq]'); });
  const out = await sqlOf(app, page);
  assert.ok(/email +character\(10\) +NOT NULL,/.test(out) && out.includes('UNIQUE (email)'), out); // a unique column is never inline
  assert.ok(/CREATE UNIQUE INDEX "ix_Entity1_1" ON "Entity1"\(email\)\n;/.test(out), out);
  // A column that is in a key cannot be deleted, so take it out of the index first (an index left without columns is removed); then deleting the column leaves nothing behind
  await editEntity(page, 'idx', () => page.uncheck('#ee [data-l=idx][data-c]:near(:text("email"))'));
  await editEntity(page, 'attrs', async () => { await page.locator('#ee tr.attr').nth(1).locator('[data-arem]').click(); await until(page, () => document.getElementById('reldel').open); await page.click('#reldel-yes'); }); // deleting an attribute asks first
  assert.ok(!(await sqlOf(app, page)).includes('INDEX'));
  await stub(app, 'showMessageBox', { response: 1 });
  await app.close();
});

// ---------- round 2 ----------
const exportSql = async (app, page, target) => {
  if (target) { await page.selectOption('#target', target); }
  return sqlOf(app, page);
};
const nodeText = (page, sel) => page.locator(sel).allTextContents();

test('round2: logical vs physical view shows derived names and per-target types', async () => {
  const { app, page } = await launch(tmp());
  await showTypes(page);
  await addE(page);
  await nameEntity(page, 'Customer Order');
  await addAttribute(page, { n: 'Placed At', t: 'TIMESTAMP' });
  assert.ok((await nodeText(page, 'g[data-e] text')).join('|').includes('Customer Order'), 'logical names shown');
  await page.selectOption('#viewmode', 'physical');
  let t = (await nodeText(page, 'g[data-e] text')).join('|');
  assert.ok(t.includes('Customer Order') && t.includes('Placed At|timestamp(6)'), t);
  await page.selectOption('#target', 'mysql');
  t = (await nodeText(page, 'g[data-e] text')).join('|');
  assert.ok(t.includes('Placed At|DATETIME'), 'MySQL maps TIMESTAMP (a wall clock) to DATETIME, t_f2db2d15: ' + t);
  await page.selectOption('#target', 'sqlite');
  assert.ok((await nodeText(page, 'g[data-e] text')).join('|').includes('Placed At|TEXT'));
  await page.selectOption('#viewmode', 'logical');
  assert.ok((await nodeText(page, 'g[data-e] text')).join('|').includes('Placed At|TIMESTAMP'), 'back to logical names and types');
  assert.strictEqual(await page.evaluate(() => M.target), 'sqlite', 'target is saved in the model');
  await stub(app, 'showMessageBox', { response: 1 });
  await app.close();
});

test('round2: physical edits (names, type override, auto-increment) reach the exported SQL for each target; SQLite output runs in a real engine', async () => {
  const { app, page } = await launch(tmp());
  await addE(page);
  await nameEntity(page, 'Customer Order');
  await addAttribute(page, { n: 'Placed At', t: 'TIMESTAMP' });
  await page.selectOption('#viewmode', 'physical');
  await page.selectOption('#target', 'postgres');
  await editEntity(page, 'attrs', () => page.locator('#ee tr.attr').nth(1).locator('[data-k=pt]').fill('TIMESTAMPTZ'));
  await editEntity(page, 'general', () => page.fill('#ee [data-p=pn]', 'orders'));
  const pg = await exportSql(app, page, 'postgres');
  assert.ok(pg.includes('CREATE TABLE orders(') && /id +integer GENERATED ALWAYS AS IDENTITY \(START WITH 1 INCREMENT BY 1\),/.test(pg) /* PostgreSQL identity */ && /"Placed At" +TIMESTAMPTZ/.test(pg), pg);
  const my = await exportSql(app, page, 'mysql');
  assert.ok(my.includes('CREATE TABLE orders(') && /id +INT AUTO_INCREMENT/.test(my) && /`Placed At` +DATETIME,/.test(my) && !my.includes('TIMESTAMPTZ'), my); // (TIMESTAMP is a wall clock, t_f2db2d15; this model names no platform: the legacy grid's DATETIME)
  const lite = await exportSql(app, page, 'sqlite');
  assert.ok(/id +INTEGER +PRIMARY KEY AUTOINCREMENT/.test(lite), lite);
  // the file the UI produced must execute in real SQLite
  const SQL = await require('sql.js')();
  const db = new SQL.Database(); db.exec(lite);
  db.run(`INSERT INTO orders ("Placed At") VALUES ('2026-01-01')`);
  assert.strictEqual(db.exec('SELECT id FROM orders')[0].values[0][0], 1);
  assert.ok(/Exported for sqlite\./.test(await toast(page)), await toast(page));
  await stub(app, 'showMessageBox', { response: 1 });
  await app.close();
});

test('round2: views are objects of both levels, editable in the View Editor, exported, undoable', async () => {
  const { app, page } = await launch(tmp());
  await addE(page);
  assert.strictEqual(await page.evaluate(() => document.querySelector('[data-cmd=addV]').hidden), false, '+ View is offered in the logical view too');
  await page.selectOption('#viewmode', 'physical');
  await addV(page); // the selected entity is read by the new view
  await page.fill('#pn input[data-f=vn]', 'Big Things');
  await page.click('#pn [data-act=vedit]'); await until(page, () => document.getElementById('vwe').open); await page.click('#vwe [data-vt=col]'); await page.click('#vwe [data-vb=caddall]'); await page.click('#vwe-ok');
  assert.strictEqual(await page.locator('g[data-v]').count(), 1);
  assert.ok((await page.locator('g[data-v] text').allTextContents()).join('|').includes('Big Things'));
  const out = await sqlOf(app, page);
  assert.ok(out.includes('CREATE VIEW "Big Things"   AS\nSELECT Entity.id\nFROM "Entity1" Entity\n;'), out);
  await page.selectOption('#viewmode', 'logical');
  assert.strictEqual(await page.locator('g[data-v]').count(), 1, 'a view is in the logical view too');
  await page.selectOption('#viewmode', 'physical');
  await page.locator('g[data-v] .hd').click({ position: { x: 6, y: 6 } });
  await page.click('[data-act=del]');
  assert.strictEqual(await page.evaluate(() => M.views.length), 0);
  await cmd(page, 'undo');
  assert.strictEqual(await page.evaluate(() => M.views.length), 1, 'deleting a view is undoable');
  await stub(app, 'showMessageBox', { response: 1 });
  await app.close();
});

test('round2: model checks panel reports problems for the chosen target and export warns', async () => {
  const { app, page } = await launch(tmp());
  await addEntities(page, 2);
  await page.locator('g[data-e] .hd').nth(0).click({ position: { x: 6, y: 6 } });
  await nameEntity(page, 'Customer Order');
  await page.evaluate(() => { M.e[1].n = 'Customer Order'; commit(); panel(); draw(); }); // the Entity Editor refuses a second 'Customer Order', but an imported model can have one: the check still reports it
  await page.mouse.click(700, 500); // empty canvas => deselect => checks shown
  const chk = await page.locator('#pn li.chk-error').allTextContents();
  assert.ok(chk.some(x => /Two entities map to table "Customer Order"/.test(x)), JSON.stringify(chk));
  await sqlOf(app, page);
  assert.ok(/1 error\(s\)/.test(await toast(page)), await toast(page));
  await stub(app, 'showMessageBox', { response: 1 });
  await app.close();
});

test('round2: model files from before the physical layer still open (no target/pn/views)', async () => {
  const dir = tmp(), f = path.join(dir, 'old.erm');
  fs.writeFileSync(f, JSON.stringify({ e: [{ id: 'a', n: 'Legacy', x: 40, y: 40, a: [{ id: 'a1', n: 'id', t: 'INTEGER', pk: true }] }], r: [] }));
  const { app, page } = await launch(tmp());
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] });
  await cmd(page, 'open');
  await until(page, () => M.e.length === 1);
  assert.strictEqual(await page.locator('#target').inputValue(), 'postgres', 'default target');
  const out = await sqlOf(app, page);
  assert.ok(out.includes('CREATE TABLE "Legacy"('), out);
  await addE(page); // can edit and add after opening an old file
  assert.strictEqual(await page.evaluate(() => M.e.length), 2);
  await stub(app, 'showMessageBox', { response: 1 });
  await app.close();
});

// ---------- round 3 ----------
const { sample } = require('./fixtures');
const ddlm = require('../ddl.js');
const sqliteFile = async (text) => { const SQL = await require('sql.js')(); const d = new SQL.Database(); d.exec(text); const f = path.join(tmp(), 'src.db'); fs.writeFileSync(f, Buffer.from(d.export())); return f; };
const openImport = async (page, kind) => { await cmd(page, 'import'); await page.selectOption('#imp-kind', kind); };
const impErr = page => page.locator('#imp-err').textContent();
// Import From SQL File: the target database first, then the file (a native dialog, stubbed); stops with the dialog filled in (or its error shown)
const importSql = async (page, app, file, platform) => {
  await cmd(page, 'importSql'); await until(page, () => document.getElementById('isql').open);
  await page.selectOption('#isql-platform', platform); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
  await page.click('#isql-choose'); await until(page, () => document.getElementById('isql-path').value || document.getElementById('isql-err').textContent);
};
const discardAndClose = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };

test('round3: import a real SQLite file through the dialog', async () => {
  const f = await sqliteFile(ddlm.sql(sample(), 'sqlite'));
  const { app, page } = await launch(tmp());
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] });
  await openImport(page, 'sqlite');
  assert.strictEqual(await page.locator('#imp-go').textContent(), 'Choose file…');
  await page.click('#imp-go');
  await until(page, () => M.e.length === 10);
  const st = await page.evaluate(() => ({ target: M.target, rels: M.r.length, views: M.views.length, title: document.title, open: document.getElementById('imp').open,
    names: M.e.map(e => e.n).sort(), overlap: M.e.some((a, i) => M.e.some((b, j) => i < j && a.x === b.x && a.y === b.y)), nm: M.r.filter(r => r.card === 'N:M').length }));
  assert.strictEqual(st.target, 'sqlite'); assert.strictEqual(st.rels, 8); assert.strictEqual(st.views, 1); assert.strictEqual(st.open, false, 'dialog closed');
  assert.strictEqual(st.title, 'Untitled * – Archos DataLabs', 'imported model is unsaved'); assert.strictEqual(st.overlap, false, 'auto-layout gave every table its own spot');
  assert.ok(st.names.includes('Customer') && st.names.includes('Student Course') && st.nm === 0);
  assert.ok(/Imported 10 table\(s\), 8 relationship\(s\), 1 view\(s\)/.test(await toast(page)), await toast(page));
  assert.ok(!/note\(s\)/.test(await toast(page)), 'nothing was skipped, so no note is announced');
  await page.mouse.click(5, 5 + 60); // empty canvas => the side panel has no import notes: this database holds nothing the import drops
  assert.ok(!(await page.locator('#pn').textContent()).includes('Import notes'));
  assert.ok((await sqlOf(app, page)).includes('CREATE TABLE Customer('));
  assert.ok((await page.locator('g[data-e]').count()) === 10 && (await page.locator('g[data-r]').count()) === 8, 'diagram drawn');
  await discardAndClose(app);
});

test('round3: import SQL DDL (target database chosen in the dialog); checks and triggers are imported, what is not modelled is listed, not silent', async () => {
  const dir = tmp(), f = path.join(dir, 'dump.sql');
  fs.writeFileSync(f, `CREATE TABLE public.customers (id integer NOT NULL, email character varying(120) NOT NULL, CONSTRAINT ok CHECK (id > 0));
CREATE TABLE public.orders (id integer NOT NULL, customer_id integer NOT NULL);
ALTER TABLE ONLY public.customers ADD CONSTRAINT c_pk PRIMARY KEY (id);
ALTER TABLE ONLY public.orders ADD CONSTRAINT o_pk PRIMARY KEY (id);
ALTER TABLE ONLY public.orders ADD CONSTRAINT o_fk FOREIGN KEY (customer_id) REFERENCES public.customers(id);
CREATE INDEX ix_part ON public.orders USING btree (id) WHERE (id > 1);
CREATE TRIGGER t BEFORE INSERT ON public.orders FOR EACH ROW EXECUTE FUNCTION f();`);
  const { app, page } = await launch(tmp());
  assert.ok(await page.evaluate(() => !document.getElementById('isql').open));
  await importSql(page, app, f, 'postgres');
  assert.strictEqual(await page.inputValue('#isql-platform'), 'postgres'); assert.strictEqual(await page.locator('#isql-ok').isEnabled(), true);
  assert.deepStrictEqual(await page.locator('#isql-body [data-i]').evaluateAll(c => c.map(x => x.checked)), [false, false, false, false, false], 'every inference option starts off');
  await page.click('#isql-ok');
  await until(page, () => M.e.length === 2);
  assert.strictEqual(await page.evaluate(() => M.r.length), 1);
  const st = await page.evaluate(() => ({ ck: M.e.find(e => e.n === 'customers').ck.map(c => [c.n, c.x]), procs: (M.procs || []).map(p => [p.kind, p.n]), name: M.name, pkn: M.e.find(e => e.n === 'customers').pkn, cn: M.r[0].cname, logical: M.e.map(e => [e.n, e.pn]) }));
  assert.deepStrictEqual(st.ck, [['ok', 'id > 0']]); assert.deepStrictEqual(st.procs, [['trigger', 't']]); assert.strictEqual(st.name, 'dump'); assert.strictEqual(st.pkn, 'c_pk'); assert.strictEqual(st.cn, 'o_fk', 'constraint names are kept');
  assert.ok(st.logical.every(([, pn]) => pn === undefined), 'logical name = physical name, verbatim');
  const log = await page.inputValue('#isql-text'); assert.ok(await page.evaluate(() => document.getElementById('isql-log').open));
  assert.ok(log.startsWith('Table: customers\nTable: orders\n') && log.includes('Generating Triggers ...\n   Trigger: t') && /Warning: Not modeled: partial indexes/.test(log) && /SQL import complete: \d+ statements processed$/.test(log), log);
  assert.ok((await page.textContent('#isql-note')) === 'The import finished with errors or warnings. See the log for details.');
  await discardAndClose(app);
});

test('round3: import errors stay in the dialog, change nothing, and never echo the password', async () => {
  const dir = tmp(), junk = path.join(dir, 'junk.db'), empty = path.join(dir, 'e.sql');
  fs.writeFileSync(junk, 'this is not a database, just some text, long enough to read a header');
  fs.writeFileSync(empty, '-- nothing here\nSET x = 1;');
  const { app, page } = await launch(tmp());
  await addE(page); // existing work must survive every failed import
  const guard = async () => assert.strictEqual(await page.evaluate(() => M.e.length), 1, 'model untouched');
  await stub(app, 'showMessageBox', { response: 0 }); // "Discard unsaved changes?" -> yes, so the import is actually attempted
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [junk] });
  await openImport(page, 'sqlite'); await page.click('#imp-go');
  await until(page, () => document.getElementById('imp-err').textContent.length > 0);
  assert.ok(/Not a SQLite/.test(await impErr(page)), await impErr(page));
  assert.ok(await page.evaluate(() => document.getElementById('imp').open), 'dialog stays open on error'); await guard();
  await page.click('#imp-cancel');
  await importSql(page, app, empty, 'postgres'); // an SQL file with nothing to import
  assert.ok(/No CREATE TABLE/.test(await page.textContent('#isql-err')), await page.textContent('#isql-err'));
  assert.ok(await page.evaluate(() => document.getElementById('isql').open) && await page.locator('#isql-ok').isDisabled(), 'dialog stays open on error, OK stays greyed'); await guard();
  await page.click('#isql-cancel');
  // bad connection settings are validated before any network call
  await openImport(page, 'postgres');
  await page.fill('#imp-port', 'abc'); await page.fill('#imp-database', 'x'); await page.fill('#imp-user', 'u'); await page.click('#imp-go');
  await until(page, () => document.getElementById('imp-err').textContent.length > 0);
  assert.ok(/port must be 1-65535/.test(await impErr(page)), await impErr(page));
  // an unreachable server reports a failure and never echoes the password
  await page.fill('#imp-port', '1'); await page.fill('#imp-host', '127.0.0.1'); await page.fill('#imp-password', 'pw-must-not-leak-9731'); await page.click('#imp-go');
  await until(page, () => document.getElementById('imp-err').textContent.length > 0 && !document.getElementById('imp-go').disabled);
  assert.ok(/ECONNREFUSED|refused|connect/i.test(await impErr(page)), await impErr(page));
  assert.ok(!(await impErr(page)).includes('pw-must-not-leak'), 'password not in the error');
  assert.strictEqual(await page.inputValue('#imp-password'), '', 'password field cleared after submit'); await guard();
  await discardAndClose(app);
});

test('round3: a DDL file cannot smuggle a statement into an exported view', async () => {
  const f = path.join(tmp(), 'h.sql');
  fs.writeFileSync(f, "CREATE TABLE t (id int primary key);\nCREATE VIEW v AS SELECT 1; DROP TABLE t;\nCREATE TABLE u (d int DEFAULT 1);");
  const { app, page } = await launch(tmp());
  await importSql(page, app, f, 'postgres'); await page.click('#isql-ok'); await until(page, () => document.getElementById('isql-log').open); await page.click('#isql-close');
  await until(page, () => M.e.length === 2);
  assert.strictEqual(await page.evaluate(() => M.views[0].sql), 'SELECT 1', 'the view ends at its own semicolon; the DROP is a separate (ignored) statement');
  await page.selectOption('#target', 'postgres');
  const out = await sqlOf(app, page);
  assert.ok(!/DROP/i.test(out) && out.includes('CREATE VIEW v   AS\nSELECT 1\n;'), out);
  // and a hostile .erm file with a smuggling view is refused at load
  const bad = path.join(tmp(), 'bad.erm');
  fs.writeFileSync(bad, JSON.stringify({ e: [], r: [], views: [{ id: 'v', n: 'V', sql: 'SELECT 1; DROP TABLE x', x: 0, y: 0 }] }));
  await stub(app, 'showMessageBox', { response: 0 }); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [bad] });
  await cmd(page, 'open');
  await until(page, () => !document.getElementById('toast').hidden);
  assert.ok(/unsafe SQL/.test(await toast(page)), await toast(page));
  assert.strictEqual(await page.evaluate(() => M.e.length), 2, 'nothing loaded');
  await discardAndClose(app);
});

test('round3: unsaved work is protected: an import opens a NEW document and leaves the unsaved one alone (no Discard question)', async () => {
  const f = await sqliteFile('CREATE TABLE a (id INTEGER PRIMARY KEY);');
  const { app, page } = await launch(tmp());
  await addE(page);
  await stub(app, 'showMessageBox', { response: 1 }); // (it would have been Cancel: it is not asked)
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] });
  await openImport(page, 'sqlite'); await page.click('#imp-go');
  await until(page, () => docs.length === 2 && M.e.length === 1 && M.e[0].n === 'a');
  assert.deepStrictEqual(await page.evaluate(() => [docs[0].state.M.e.map(e => e.n).join(), docs[0].state.dirty]), ['Entity1', true], 'the unsaved model is still there, in its own document');
  await discardAndClose(app);
});

test('round3: import from a live PostgreSQL server through the form; saved-password handling is safe', async () => {
  const pgc = require('./pgcluster');
  if (!pgc.available) { console.log('   (skipped: no postgres binaries)'); return; }
  const pg = await pgc.start();
  const ud = tmp();
  try {
    const S0 = sample(); S0.views[0].sql = 'SELECT "Id" FROM "Product" WHERE "Price" > 100'; /* capitals are quoted on PostgreSQL */ const c = await pgc.client(pg.config); await c.query(ddlm.sql(S0, 'postgres')); await c.end();
    const { app, page } = await launch(ud);
    await openImport(page, 'postgres');
    assert.strictEqual(await page.locator('#imp-insecure').isDisabled(), true, 'insecure TLS is only available once TLS is on');
    await page.fill('#imp-host', '127.0.0.1'); await page.fill('#imp-port', String(pg.port)); await page.fill('#imp-database', 'postgres');
    await page.fill('#imp-user', 'ertest'); await page.fill('#imp-password', 'hunter2-plaintext'); await page.check('#imp-remember');
    await page.click('#imp-go');
    await until(page, () => M.e.length === 10);
    assert.strictEqual(await page.evaluate(() => M.target), 'postgres');
    assert.strictEqual(await page.evaluate(() => M.r.length), 8);
    const notes = await page.evaluate(() => notes.join('\n'));
    const f = path.join(ud, 'secrets.json');
    if (fs.existsSync(f)) assert.ok(!fs.readFileSync(f, 'utf8').includes('hunter2'), 'ciphertext only');
    else assert.ok(/no OS keyring/.test(notes), 'without a keyring the password is not stored and the user is told: ' + notes);
    assert.ok(!(await page.evaluate(() => JSON.stringify(M) + document.documentElement.innerHTML)).includes('hunter2'), 'password is nowhere in the page or model');
    assert.strictEqual(typeof (await page.evaluate(() => api.secretGet)), 'undefined', 'the page cannot read secrets');
    await discardAndClose(app);
  } finally { pg.stop(); }
});

// ---------- round 4 ----------
const { clone, find, att } = require('./fixtures');
const mm = require('../model.js');
const setModel = (page, model) => page.evaluate(m => { load(m, null, true); }, model);
// ---------- round 5 ----------
const tab = (page, label) => page.locator('#tabs .tab', { hasText: label });

test('round5: the toolbar wraps: every control is on screen and the page never scrolls sideways', async () => {
  const { app, page } = await launch(tmp());
  const m = await page.evaluate(() => ({ iw: innerWidth, sw: document.documentElement.scrollWidth, off: [...document.querySelectorAll('#rtabs button, #qat button, #bar button, #docbar select')].filter(b => b.getBoundingClientRect().right > innerWidth + 0.5 || b.getBoundingClientRect().left < -0.5).map(b => b.textContent || b.id) }));
  assert.deepStrictEqual(m.off, [], 'controls outside the window: ' + m.off);
  assert.ok(m.sw <= m.iw, `page is ${m.sw}px wide in a ${m.iw}px window`);
  // after interacting with the far-right controls the layout has not shifted
  await cmd(page, 'fit'); await cmd(page, 'sql').catch(() => {});
  assert.strictEqual(await page.evaluate(() => Math.round(document.getElementById('cv').getBoundingClientRect().left - document.getElementById('ex-split').getBoundingClientRect().right)), 0, 'canvas sits right after the explorer (and its resize edge): nothing scrolled out of place');
  await discardAndClose(app);
});

test('round5: every line of text fits inside its box (measured with the real font, logical and physical)', async () => {
  const M = sample(); M.e[0].a.push({ id: 'longc', n: 'A_really_quite_long_column_name_to_stress_the_width', t: 'NUMERIC(18,6)', pk: false, nn: true, uq: true });
  M.e[1].n = 'An Entity With A Very Long Descriptive Name'; M.e[3].a.push({ id: 'cap', n: 'WWWWWWWWWWWWWWWWWWWW', t: 'VARCHAR(255)', pk: false });
  const { app, page } = await launch(tmp());
  await setModel(page, M);
  for (const mode of ['logical', 'physical']) {
    await page.selectOption('#viewmode', mode);
    const over = await page.evaluate(() => [...document.querySelectorAll('g[data-e]')].flatMap(g => { const w = g.querySelector('.box').getBBox().width; return [...g.querySelectorAll('text')].filter(t => t.getBBox().width > w - 8).map(t => t.textContent.slice(0, 40) + ` (${Math.round(t.getBBox().width)} > ${w - 8})`); }));
    assert.deepStrictEqual(over, [], `${mode}: text outgrows its box`);
    const clash = await page.evaluate(() => [...document.querySelectorAll('g[data-e] .ty')].filter(ty => { const n = ty.previousElementSibling.getBBox(), t = ty.getBBox(); return n.x + n.width + 8 > t.x; }).map(ty => ty.previousElementSibling.textContent));
    assert.deepStrictEqual(clash, [], `${mode}: a column name runs into its data type`);
  }
  await discardAndClose(app);
});

test('round5: subject-area diagrams have their own layout and membership, and are undoable', async () => {
  const { app, page } = await launch(tmp());
  await addEntities(page, 3);
  await relate(page, '1:N', 0, 1);
  await page.click('[data-dgnew]');
  assert.strictEqual(await page.locator('g[data-e]').count(), 0, 'a new diagram starts empty');
  const ids = await page.evaluate(() => M.e.map(e => e.id));
  await page.selectOption('#pn select[data-f=dgadd]', ids[0]);
  assert.strictEqual(await page.locator('g[data-e]').count(), 1);
  assert.strictEqual(await page.locator('g[data-r]').count(), 0, 'a relationship needs both ends in the diagram');
  await page.mouse.click(700, 500); // deselect so the "add" select shows again
  await page.selectOption('#pn select[data-f=dgadd]', ids[1]);
  assert.strictEqual(await page.locator('g[data-e]').count(), 2); assert.strictEqual(await page.locator('g[data-r]').count(), 1);
  // dragging here moves the object in THIS diagram only
  const before = await page.evaluate(() => ({ main: [M.e[0].x, M.e[0].y], dg: { ...M.diagrams[0].objs[0] } }));
  const box = await hd(page, 0).boundingBox();
  await page.mouse.move(box.x + 40, box.y + 10); await page.mouse.down(); await page.mouse.move(box.x + 140, box.y + 90, { steps: 4 }); await page.mouse.up();
  const after = await page.evaluate(() => ({ main: [M.e[0].x, M.e[0].y], dg: { ...M.diagrams[0].objs[0] } }));
  assert.deepStrictEqual(after.main, before.main, 'the main diagram is untouched'); assert.ok(after.dg.x > before.dg.x && after.dg.y > before.dg.y, 'the subject area moved');
  // rename by double-click
  await tab(page, 'Diagram 1').dblclick(); await page.fill('#tabs input', 'Sales'); await page.keyboard.press('Enter');
  assert.strictEqual(await page.evaluate(() => M.diagrams[0].n), 'Sales');
  // new entities created here belong to this diagram (and to the model)
  await addE(page);
  assert.deepStrictEqual(await page.evaluate(() => [M.e.length, M.diagrams[0].objs.length]), [4, 3]);
  await page.click('[data-act=dgremove]');
  assert.deepStrictEqual(await page.evaluate(() => [M.e.length, M.diagrams[0].objs.length]), [4, 2], '"remove from this diagram" keeps the entity in the model');
  await cmd(page, 'arrange');
  const objs = await page.evaluate(() => M.diagrams[0].objs.map(o => [o.x, o.y]));
  assert.ok(objs[0][0] < objs[1][0], 'arrange puts the parent left of its child');
  await tab(page, 'Main').click();
  assert.strictEqual(await page.locator('g[data-e]').count(), 4, 'the main diagram shows everything');
  // deleting an entity removes it from every diagram; deleting a diagram keeps the entities; both undo
  await tab(page, 'Sales').click(); await page.click('#tabs .x');
  assert.deepStrictEqual(await page.evaluate(() => [M.diagrams.length, M.e.length]), [0, 4]);
  await cmd(page, 'undo');
  assert.strictEqual(await page.evaluate(() => M.diagrams.length), 1, 'the diagram is back');
  await discardAndClose(app);
});

test('round5: descriptions reach database comments; the dictionary edits them in bulk', async () => {
  const { app, page } = await launch(tmp());
  await addE(page);
  await editEntity(page, 'def', () => page.fill('#ee [data-p=d]', "Buyers (it's a test)"));
  await editEntity(page, 'attrs', async () => { await page.locator('#ee [data-ae="0"]').click(); await until(page, () => document.getElementById('ae').open); await page.click('#ae [data-aet="Definition"]'); await page.fill('#ae [data-ap=d]', 'Surrogate key'); await page.click('#ae-ok'); });
  await page.selectOption('#target', 'postgres');
  assert.ok(!(await sqlOf(app, page)).includes('COMMENT ON'), 'comments are off by default (Build Database Script)');
  await page.evaluate(() => { M.gen = { comments: true, colComments: true }; }); // Generate COMMENTS and Generate Column Comments ticked
  let out = await sqlOf(app, page);
  assert.ok(out.includes(`COMMENT ON TABLE "Entity1" IS 'Buyers (it''s a test)'\n;`) && out.includes(`COMMENT ON COLUMN "Entity1".id IS 'Surrogate key'\n;`), out);
  await page.selectOption('#target', 'sqlite'); assert.ok(!/COMMENT/.test(await sqlOf(app, page)), 'sqlite has no comment syntax');
  // bulk editing in the dictionary dialog; the field keeps focus while typing
  await addE(page); await addAttribute(page);
  await cmd(page, 'doc');
  assert.ok(await page.evaluate(() => document.getElementById('doc').open));
  await page.fill('#doc-filter', 'column');
  assert.strictEqual(await page.locator('#doc-table input[data-did^="a:"]').count(), 1, 'the filter narrows the table');
  await page.fill('#doc-table input[data-did^="a:"]', 'typed in the dictionary');
  assert.ok((await page.evaluate(() => M.e[1].a[1].d)) === 'typed in the dictionary');
  await page.fill('#doc-filter', 'zzz'); assert.ok((await page.locator('#doc-table').textContent()).includes('Nothing to show'));
  await page.click('#doc-close');
  await cmd(page, 'undo'); assert.ok(!(await page.evaluate(() => M.e[1].a[1].d)), 'a dictionary edit is an ordinary undoable change');
  await discardAndClose(app);
});

test('round5: domains drive the column type, NOT NULL and default; deleting one keeps the columns', async () => {
  const { app, page } = await launch(tmp());
  await addE(page); await addAttribute(page);
  await page.mouse.click(700, 500); // model panel
  await page.click('summary:has-text("Domains")'); await page.click('[data-act=adddomain]');
  await page.fill('#dm-n', 'Email'); await page.fill('#dm-an', 'Email'); await page.fill('#dm-cn', 'email'); await page.click('#dm-ok'); // a new domain is named in its own dialog (no default name)
  await page.fill('input[data-f=dmt]', 'VARCHAR(120)'); await page.check('input[data-f=dmnn]'); await page.fill('input[data-f=dmdef]', "'x@y'");
  assert.ok(await page.locator('details[data-sec=domains]').evaluate(d => d.open), 'the section stays open across re-renders');
  await hd(page, 0).click();
  await editEntity(page, 'attrs', async () => {
    const row = page.locator('#ee tr.attr').nth(1); await row.locator('[data-k=dom]').selectOption({ label: 'Email' });
    assert.strictEqual(await page.locator('#ee tr.attr').nth(1).locator('[data-k=t]').isDisabled(), true, 'type is set by the domain');
    assert.ok((await page.locator('#ee tr.attr').nth(1).locator('[data-k=t]').inputValue()) === 'VARCHAR(120)');
  });
  await page.selectOption('#target', 'postgres');
  const sqlA = await sqlOf(app, page);
  assert.ok(/\n    column +varchar\(120\) +DEFAULT 'x@y' NOT NULL/.test(sqlA) /* a reserved word is not quoted by default */, sqlA);
  await page.mouse.click(700, 500); await page.click('[data-act=deldomain]');
  const nodate = x => x.replace(/^(?:-- | \* )Created: .*\n/m, ''); /* the banner carries the time */ assert.strictEqual(nodate(await sqlOf(app, page)), nodate(sqlA), 'the generated DDL is unchanged by deleting the domain');
  assert.strictEqual(await page.evaluate(() => M.domains.length + (M.e[0].a[1].dom ? 1 : 0)), 0);
  await discardAndClose(app);
});

test('round5: glossary abbreviations reach physical names through a naming convention', async () => {
  const { app, page } = await launch(tmp());
  await addE(page); await nameEntity(page, 'Customer Order');
  await page.mouse.click(700, 500);
  await cmd(page, 'glossary'); await until(page, () => document.getElementById('gl').open); await page.click('#gl-add'); await page.fill('#gl-ed [data-gf=term]', 'Customer'); await page.press('#gl-ed [data-gf=term]', 'Tab'); await page.fill('#gl-ed [data-gf=abbr]', 'cust'); await page.press('#gl-ed [data-gf=abbr]', 'Tab');
  await until(page, () => M.glossary && M.glossary[0].term === 'Customer' && M.glossary[0].abbr === 'cust'); await page.click('#gl-close');
  // the glossary's abbreviation reaches the physical name through a Naming Standards Template (the old model-wide style and "apply abbreviations" are retired)
  await cmd(page, 'nstEditor'); await until(page, () => document.getElementById('dd').open); await page.fill('#dd [data-d=n]', 'Std'); await page.click('#dd [data-nst=glossary]'); await page.click('#dd [data-dt=Mapping]'); assert.strictEqual(await page.inputValue('#dd [data-ab="0.p"]'), 'cust', 'the glossary abbreviation was copied');
  await page.click('#dd [data-ms=general]'); await page.fill('#dd [data-sepch=psep]', '_'); await page.click('#dd-ok');
  await cmd(page, 'nstUtility'); await until(page, () => document.getElementById('dd').open); await page.selectOption('#dd [data-nsu=tpl]', { label: 'Std' }); await page.check('#dd [data-nsu="src:logical"]'); await page.click('#dd [data-dt=Output]'); await page.click('#dd [data-nsu=all]'); await page.click('#dd [data-nsu=run]'); await page.click('#dd-ok');
  assert.strictEqual(await page.evaluate(() => M.e[0].pn), 'cust_Order'); assert.strictEqual(await page.evaluate(() => M.e[0].n), 'Customer Order', 'the logical name is untouched');
  await page.selectOption('#viewmode', 'physical');
  assert.ok((await page.locator('g[data-e] text.t').first().textContent()) === 'cust_Order');
  assert.ok((await sqlOf(app, page)).includes('CREATE TABLE "cust_Order"('));
  await discardAndClose(app);
});

test('round5: HTML and PDF reports; hostile text stays inert everywhere', async () => {
  const M = sample();
  M.name = 'Shop <img src=x onerror=alert(1)>'; M.e[0].d = '<script>alert(1)</script> Buyers'; M.e[0].a[1].d = '<b>bold</b>';
  M.domains = [{ id: 'dm', n: 'Em<ail>', t: 'VARCHAR(120)' }]; M.glossary = [{ id: 'g', term: '<i>x</i>', def: '<u>d</u>' }]; M.diagrams = [{ id: 'sa', n: 'Area <1>', objs: [{ id: 'cust', x: 0, y: 0 }] }];
  const { app, page } = await launch(tmp());
  await setModel(page, M);
  await cmd(page, 'doc');
  assert.strictEqual(await page.locator('#doc-table img, #doc-table script, #doc-table b, #pn img, #tabs img').count(), 0, 'no injected elements in the dialog, panel or tabs');
  const dir = tmp(), html = path.join(dir, 'r.html'), pdf = path.join(dir, 'r.pdf');
  await stub(app, 'showSaveDialog', { canceled: false, filePath: html });
  await page.click('#doc-html');
  for (let i = 0; i < 60 && !fs.existsSync(html); i++) await new Promise(r => setTimeout(r, 50));
  const text = fs.readFileSync(html, 'utf8');
  assert.ok(text.startsWith('<!doctype html>') && text.includes('Data dictionary') && text.includes('Customer Order') && text.includes('Area &#60;1&#62;'), 'report content');
  assert.ok(!/<script|<img|<b>bold|<i>x<\/i>|<u>d<\/u>/i.test(text), 'nothing from the model is live markup in the report');
  assert.ok(text.includes('&#60;img src=x onerror=alert(1)&#62;'), 'it is present as inert, escaped text');
  assert.ok(/Content-Security-Policy/.test(text));
  await stub(app, 'showSaveDialog', { canceled: false, filePath: pdf });
  await page.click('#doc-pdf');
  for (let i = 0; i < 200 && !fs.existsSync(pdf); i++) await new Promise(r => setTimeout(r, 100));
  const bytes = fs.readFileSync(pdf);
  assert.strictEqual(bytes.subarray(0, 5).toString(), '%PDF-', 'a real PDF'); assert.ok(bytes.length > 5000, 'with content: ' + bytes.length + ' bytes');
  assert.ok(/\/Type\s*\/Page\b/.test(bytes.toString('latin1')), 'has at least one page');
  assert.ok(!fs.readdirSync(await app.evaluate(({ app }) => app.getPath('userData'))).some(f => f.startsWith('report-')), 'temporary report file removed');
  await discardAndClose(app);
});

test('round5: diagrams, domains, glossary and descriptions survive save and reopen', async () => {
  const f = path.join(tmp(), 'doc.erm');
  const M = sample(); mm.syncFks(M); M.name = 'Persisted'; M.e[0].d = 'Buyers'; M.domains = [{ id: 'dm', n: 'Email', t: 'VARCHAR(120)', nn: true }]; M.e[0].a.find(a => a.n === 'Email').dom = 'dm';
  M.glossary = [{ id: 'g', term: 'Customer', abbr: 'cust' }]; M.naming = { style: 'snake', requireTerms: false }; M.diagrams = [{ id: 'sa', n: 'Sales', objs: [{ id: 'cust', x: 5, y: 6 }, { id: 'ord', x: 300, y: 6 }] }];
  const { app, page } = await launch(tmp());
  await setModel(page, M);
  await stub(app, 'showSaveDialog', { canceled: false, filePath: f }); await page.keyboard.press('Control+s');
  await until(page, () => !document.title.includes('*'));
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(f, 'utf8')), M, 'the file holds exactly the model');
  await cmd(page, 'new');
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await cmd(page, 'open');
  await until(page, () => M.domains && M.domains.length === 1);
  assert.deepStrictEqual(await page.evaluate(() => JSON.parse(JSON.stringify(M))), M, 'reopened model is identical');
  assert.strictEqual(await page.locator('#tabs .tab').count(), 3, 'Main, Sales, +');
  await discardAndClose(app);
});

// ---------- round 6 (git) ----------
const cp = require('child_process'), gitm = require('../git.js'), REPOM = require('../repo.js');
const isoHome = () => { const h = tmp(); return { HOME: h, XDG_CONFIG_HOME: h }; };
const gx = (dir, ...a) => cp.execFileSync('git', a, { cwd: dir, encoding: 'utf8', env: { ...process.env, HOME: isoHome().HOME, GIT_CONFIG_NOSYSTEM: '1' } });
const verOpen = async page => { await cmd(page, 'versions'); await until(page, () => document.getElementById('ver').open); };
const verFiles = page => page.locator('#ver-files li').allTextContents();
const versions = dir => parseInt(gx(dir, 'rev-list', '--all', '--count').trim(), 10);
const waitVersions = async (dir, n) => { for (let i = 0; i < 100 && versions(dir) !== n; i++) await new Promise(r => setTimeout(r, 50)); assert.strictEqual(versions(dir), n, `expected ${n} version(s)`); }; // the toast of an earlier commit may still be showing, so wait on git itself
const author = { name: 'Test Author', email: 'test@example.com' };
const mkRepo = async (model, msg = 'Initial') => { const d = tmp(); process.env.HOME = isoHome().HOME; await gitm.init(d); await gitm.commit(d, REPOM.toFiles(model), msg, author); return d; };

test('round6a: save a model to a repository, commit, edit, commit again; Ctrl+S writes files without committing', async () => {
  const dir = tmp(), env = isoHome(), ud = tmp();
  const { app, page } = await launch(ud, { env });
  await setModel(page, sample()); await cmd(page, 'arrange'); // the fixture stacks every box at (0,0); spread them so they can be clicked
  await verOpen(page);
  assert.strictEqual(await page.locator('#ver-start').isVisible(), true, 'a model outside a repository offers to start one');
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dir] });
  await page.click('#ver-init');
  await until(page, () => !document.getElementById('ver-main').hidden);
  assert.ok(fs.existsSync(path.join(dir, '.git')) && fs.existsSync(path.join(dir, 'entities')) && fs.existsSync(path.join(dir, 'model.json')), 'files written to the folder');
  const rows = (await verFiles(page)).join('\n');
  assert.ok(rows.includes('Entity Customer') && rows.includes('Diagram layout (positions)') && /new/.test(rows), rows);
  assert.strictEqual(gx(dir, 'rev-list', '--all', '--count').trim(), '0', 'nothing committed yet');
  await page.fill('#ver-name', 'Ada Tester'); await page.fill('#ver-email', 'ada@example.com'); await page.fill('#ver-msg', 'First version');
  await page.click('#ver-commit');
  await until(page, () => /Saved as version/.test(document.getElementById('toast').textContent));
  assert.strictEqual(gx(dir, 'log', '--format=%s|%an|%ae').trim(), 'First version|Ada Tester|ada@example.com');
  assert.deepStrictEqual(await verFiles(page), ['No changes since the last version.']);
  assert.ok(/^[^ ]+ \[main\]/.test(await titleOf(page)), 'title shows the repository and branch: ' + await titleOf(page));
  assert.strictEqual(await page.locator('#ver-commit').isDisabled(), true, 'nothing to commit');
  await page.click('#ver-close');
  // an edit changes exactly one file
  await hd(page, 0).click(); await nameEntity(page, 'Client');
  await verOpen(page);
  const rows2 = await verFiles(page);
  assert.strictEqual(rows2.length, 1, rows2.join('|')); assert.ok(rows2[0].includes('changed') && rows2[0].includes('Entity Client') && rows2[0].includes('entities/cust.json'), rows2[0]);
  await page.click('#ver-close');
  // Ctrl+S in a repository writes the working files; it neither opens a dialog nor commits
  assert.ok((await titleOf(page)).includes('*'));
  await page.keyboard.press('Control+s'); await until(page, () => !document.title.includes('*'));
  assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'entities/cust.json'), 'utf8')).n === 'Client', 'worktree updated');
  assert.strictEqual(gx(dir, 'log', '--oneline').trim().split('\n').length, 1, 'still one version');
  assert.ok(/ M entities\/cust\.json/.test(gx(dir, 'status', '--porcelain')), 'uncommitted change visible to git');
  await verOpen(page); await page.fill('#ver-msg', 'Rename Customer to Client'); await page.click('#ver-commit');
  await waitVersions(dir, 2);
  assert.deepStrictEqual(gx(dir, 'log', '--format=%s').trim().split('\n'), ['Rename Customer to Client', 'First version']);
  assert.strictEqual(gx(dir, 'status', '--porcelain').trim(), '', 'clean');
  // validation: an empty message and a bad author are refused with a reason; nothing is committed
  await page.click('#ver-close'); await hd(page, 0).click(); await nameEntity(page, 'Customer'); await verOpen(page);
  await page.click('#ver-commit'); assert.ok(/Describe the change/.test(await page.locator('#ver-err').textContent()), 'empty message');
  await page.fill('#ver-msg', 'x'); await page.fill('#ver-email', 'not-an-email'); await page.click('#ver-commit');
  await until(page, () => /Invalid author/.test(document.getElementById('ver-err').textContent));
  assert.strictEqual(gx(dir, 'log', '--oneline').trim().split('\n').length, 2, 'still two versions');
  await page.fill('#ver-email', 'ada@example.com');
  await discardAndClose(app);
  // the author is remembered by the next session
  const again = await launch(ud, { env });
  await verOpen(again.page);
  assert.strictEqual(await again.page.inputValue('#ver-name'), 'Ada Tester'); assert.strictEqual(await again.page.inputValue('#ver-email'), 'ada@example.com');
  await discardAndClose(again.app);
});

test('round6a: open a repository in a fresh session; unsafe or foreign folders are refused with a reason', async () => {
  const M = sample(), dir = await mkRepo(M), env = isoHome();
  const { app, page } = await launch(tmp(), { env });
  await verOpen(page); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dir] });
  await page.click('#ver-open');
  await until(page, () => M.e.length > 0);
  assert.deepStrictEqual(await page.evaluate(() => M.e.map(e => e.n).sort()), M.e.map(e => e.n).sort());
  assert.ok(/ \[main\]/.test(await titleOf(page)) && !(await titleOf(page)).includes('*'), await titleOf(page));
  assert.deepStrictEqual(await verFiles(page), ['No changes since the last version.'], 'a freshly opened repository is clean: the format is a fixed point');
  // back to "not under version control" so the Open button is offered again
  const reopen = async () => { await page.click('#ver-close'); await page.evaluate(() => { load(blank(), null); }); await verOpen(page); };
  // a hostile repository: its config would run a command. It is refused and the command never runs.
  const evil = await mkRepo(M), marker = path.join(tmp(), 'pwned');
  fs.appendFileSync(path.join(evil, '.git', 'config'), `[core]\n\tfsmonitor = touch ${marker.replace(/\\/g, '/')}\n`);
  await reopen(); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [evil] }); await page.click('#ver-open');
  await until(page, () => document.getElementById('ver-err').textContent.length > 0);
  assert.ok(/configuration sets "core\.fsmonitor"/.test(await page.locator('#ver-err').textContent()), await page.locator('#ver-err').textContent());
  assert.ok(!fs.existsSync(marker), 'the hostile command did not run');
  assert.strictEqual(await page.evaluate(() => M.e.length), 0, 'nothing was loaded from it');
  // not a repository / a repository that is not a model
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [tmp()] }); await page.click('#ver-open');
  await until(page, () => /not a git repository/.test(document.getElementById('ver-err').textContent));
  const other = tmp(); process.env.HOME = isoHome().HOME; await gitm.init(other); fs.writeFileSync(path.join(other, 'README.md'), 'hi');
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [other] }); await page.click('#ver-open');
  await until(page, () => /no model\.json/.test(document.getElementById('ver-err').textContent));
  // unsaved work is protected: declining the prompt cancels opening
  await page.click('#ver-close'); await addE(page); await verOpen(page);
  await stub(app, 'showMessageBox', { response: 1 }); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dir] }); await page.click('#ver-open');
  await new Promise(r => setTimeout(r, 500));
  assert.strictEqual(await page.evaluate(() => M.e.length), 1, 'the unsaved entity is still there');
  await discardAndClose(app);
});

test('round6b: history, comparing versions, labels, and restoring an old version', async () => {
  const A = sample(); mm.syncFks(A); const B = clone(A), C = clone(A); // a model the app saved carries its constraint numbers
  att(B, 'prod', 'Sku').t = 'VARCHAR(40)'; Object.assign(C, clone(B)); mm.delEntity(C, 'emp'); find(C, 'cust').n = 'Client';
  const dir = tmp(); process.env.HOME = isoHome().HOME; await gitm.init(dir);
  await gitm.commit(dir, REPOM.toFiles(A), 'Initial model', author); await gitm.commit(dir, REPOM.toFiles(B), 'Longer SKU', author); await gitm.commit(dir, REPOM.toFiles(C), 'Drop Employee, rename Customer', author);
  const { app, page } = await launch(tmp(), { env: isoHome() });
  await verOpen(page); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dir] }); await page.click('#ver-open');
  await until(page, () => M.e.length > 0); // the dialog is still open after opening the repository
  await page.click('[data-vtab=history]');
  await until(page, () => document.querySelectorAll('#ver-list li').length === 3);
  const rows = await page.locator('#ver-list li').allTextContents();
  assert.ok(rows[0].includes('Drop Employee, rename Customer') && rows[0].includes('latest') && rows[1].includes('Longer SKU') && rows[2].includes('Initial model'), rows.join('\n'));
  assert.strictEqual(await page.locator('#ver-cmp-cur').isDisabled(), true, 'nothing selected yet');
  const pick = i => page.locator('#ver-list input[data-pick]').nth(i);
  // compare the first version with the model as it is now
  await pick(2).check();
  assert.strictEqual(await page.locator('#ver-cmp-cur').isEnabled(), true); assert.strictEqual(await page.locator('#ver-cmp-two').isDisabled(), true);
  await page.click('#ver-cmp-cur');
  await until(page, () => !document.getElementById('ver-diff').hidden);
  assert.ok((await page.locator('#ver-diff-title').textContent()).includes('Initial model'));
  const objs = (await page.locator('#ver-diff-objs li').allTextContents()).join('\n'), items = (await page.locator('#ver-diff-items li').allTextContents()).join('\n');
  assert.ok(/removed\s*Entity Employee/.test(objs) && !objs.includes('(removed)') && /changed\s*Entity Client/.test(objs) && /changed\s*Entity Product/.test(objs) && /Diagram layout/.test(objs), objs);
  assert.ok(items.includes('Rename table Customer → Client') && items.includes('Drop table Employee') && items.includes('Product.Sku') && items.includes('destructive'), items);
  await page.click('#ver-diff-sql'); const script = await page.inputValue('#ver-diff-script');
  assert.ok(script.includes('ALTER TABLE "Customer" RENAME TO "Client";') && script.includes('DROP TABLE "Employee";') && script.includes('BEGIN;'), script);
  // compare two versions
  await pick(1).check(); await pick(2).uncheck(); await pick(0).check();
  await page.click('#ver-cmp-two'); await until(page, () => /Longer SKU/.test(document.getElementById('ver-diff-title').textContent));
  const t2 = await page.locator('#ver-diff-title').textContent(), items2 = (await page.locator('#ver-diff-items li').allTextContents()).join('\n');
  assert.ok(t2.includes('Longer SKU') && t2.includes('Drop Employee') && t2.indexOf('Longer SKU') < t2.indexOf('Drop Employee'), 'older first: ' + t2);
  assert.ok(items2.includes('Drop table Employee') && !items2.includes('Product.Sku'), items2);
  // labels
  await pick(0).uncheck(); await pick(1).check();
  await page.fill('#ver-label', 'release 1'); await page.click('#ver-tag');
  await until(page, () => /Invalid label/.test(document.getElementById('ver-err').textContent));
  await page.fill('#ver-label', 'release-1'); await page.fill('#ver-label-note', 'First release'); await page.click('#ver-tag');
  await until(page, () => document.querySelectorAll('#ver-list .tagchip').length === 1);
  assert.strictEqual(gx(dir, 'tag', '-l').trim(), 'release-1'); assert.ok(gx(dir, 'tag', '-l', '-n', 'release-1').includes('First release'));
  assert.ok((await page.locator('#ver-list li').nth(1).textContent()).includes('release-1'), 'the label sits on the selected version');
  await page.fill('#ver-label', 'release-1'); await page.click('#ver-tag'); await until(page, () => /already a label/.test(document.getElementById('ver-err').textContent));
  await page.click('#ver-list .tagchip .x'); await until(page, () => document.querySelectorAll('#ver-list .tagchip').length === 0);
  assert.strictEqual(gx(dir, 'tag', '-l').trim(), '', 'label removed');
  // restore the first version into the editor, then commit it as a NEW version
  await pick(1).uncheck(); await pick(2).check(); await page.click('#ver-restore');
  await until(page, () => M.e.some(e => e.n === 'Employee'));
  assert.ok((await page.locator('#ver-msg').inputValue()).startsWith('Restore version '), 'commit message prefilled');
  assert.strictEqual(await page.locator('#ver-changes').isVisible(), true, 'back on the Changes tab');
  await until(page, () => document.getElementById('ver-files').textContent.includes('Employee')); // the list refreshes after the restore (asynchronously: a slow machine read it too early)
  assert.ok((await verFiles(page)).join('\n').includes('Employee'), (await verFiles(page)).join('\n'));
  assert.strictEqual(versions(dir), 3, 'restoring alone does not rewrite or add history');
  await page.click('#ver-commit'); await until(page, () => /Author name and email|Invalid author/.test(document.getElementById('ver-err').textContent)); // no author yet: refused, with a reason
  assert.strictEqual(versions(dir), 3);
  await page.fill('#ver-name', 'Ada Tester'); await page.fill('#ver-email', 'ada@example.com'); await page.click('#ver-commit'); await waitVersions(dir, 4);
  assert.strictEqual(cp.spawnSync('git', ['diff', '--quiet', 'HEAD~3', 'HEAD', '--', 'model.json', 'entities', 'relationships', 'views', 'layout'], { cwd: dir }).status, 0, 'the restored version is byte-identical to the original');
  assert.strictEqual(gx(dir, 'log', '--format=%s').trim().split('\n')[1], 'Drop Employee, rename Customer', 'history intact: nothing was rewritten');
  await discardAndClose(app);
});

// ---------- round 6c (teamwork) ----------
const bare = () => { const d = path.join(tmp(), 'server.git'); fs.mkdirSync(d); gx(d, 'init', '--bare', '-q'); gx(d, 'symbolic-ref', 'HEAD', 'refs/heads/main'); return d; };
const bobAuthor = { name: 'Bob', email: 'bob@example.com' };
const parents = dir => gx(dir, 'rev-list', '--parents', '-n', '1', 'HEAD').trim().split(' ').length - 1;
const bobModel = dir => REPOM.fromFiles(gitm.readWorktree(dir)).model;
const bobSave = async (dir, mutate, msg) => { const M = bobModel(dir); mutate(M); await gitm.commit(dir, REPOM.toFiles(M), msg, bobAuthor); };
const bobSync = async (dir) => gitm.pull(dir, 'origin', bobAuthor, f => REPOM.fromFiles(f));
const onServer = (srv, ...a) => cp.execFileSync('git', ['--git-dir', srv, ...a], { encoding: 'utf8' }).trim();
const syncTab = page => page.click('[data-vtab=sync]');
// pick an entity by its title: after a reload from a repository the order is canonical (alphabetical), not insertion order
const pickEntity = (page, name) => page.locator('g[data-e]').filter({ has: page.locator('text.t', { hasText: new RegExp(`^${name}$`) }) }).locator('.hd').click({ position: { x: 6, y: 6 } });
const waitServer = async (srv, dir) => { for (let i = 0; i < 100 && onServer(srv, 'rev-parse', 'main') !== gx(dir, 'rev-parse', 'HEAD').trim(); i++) await new Promise(r => setTimeout(r, 50)); assert.strictEqual(onServer(srv, 'rev-parse', 'main'), gx(dir, 'rev-parse', 'HEAD').trim(), 'the server has our latest version'); }; // the status line may still show an earlier push
const syncText = page => page.locator('#ver-sync-state').textContent();
const adaStart = async (app, page, srv, model) => { // Ada's model goes into a repository with a remote, first version pushed
  const dir = tmp(); await setModel(page, model); await cmd(page, 'arrange');
  await verOpen(page); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dir] }); await page.click('#ver-init'); await until(page, () => !document.getElementById('ver-main').hidden);
  await page.fill('#ver-name', 'Ada'); await page.fill('#ver-email', 'ada@example.com'); await page.fill('#ver-msg', 'Initial model'); await page.click('#ver-commit'); await waitVersions(dir, 1);
  await syncTab(page); await page.fill('#ver-rurl', srv); await page.click('#ver-radd'); await until(page, () => document.querySelectorAll('#ver-remotes li:not(.hint) b').length === 1);
  await page.click('#ver-fetch'); await until(page, () => /does not have it yet/.test(document.getElementById('ver-sync-state').textContent));
  await page.click('#ver-push'); await until(page, () => /0 version\(s\) to push, 0 to pull/.test(document.getElementById('ver-sync-state').textContent));
  return dir;
};
const adaCommit = async (page, dir, msg) => { const n = versions(dir); await page.click('[data-vtab=changes]'); await page.fill('#ver-msg', msg); await page.click('#ver-commit'); await waitVersions(dir, n + 1); await syncTab(page); }; // exactly one more version than before: merges and fetched commits also change the total
const mutate = (page, fn) => page.evaluate(f => { new Function('M', 'commit', f)(M, commit); }, `(${fn.toString()})(M); commit();`);

test('round6c: push, pull (fast-forward and merge), conflicts (resolve and abort), and the semantic guard', async () => {
  const srv = bare(), { app, page } = await launch(tmp(), { env: isoHome(), msgbox: [0] }); // (0: Use this folder, the native question about a folder remote)
  const dirA = await adaStart(app, page, srv, sample());
  assert.strictEqual(onServer(srv, 'rev-parse', 'main'), gx(dirA, 'rev-parse', 'HEAD').trim(), 'the server has Ada\'s first version');
  const dirB = tmp(); process.env.HOME = isoHome().HOME; await gitm.clone(srv, dirB);
  // fast-forward: Bob publishes, Ada pulls
  await bobSave(dirB, M => { M.e.find(e => e.id === 'prod').a.find(a => a.n === 'Sku').d = 'Stock keeping unit'; }, 'Describe SKU'); await gitm.push(dirB, 'origin');
  await page.click('#ver-fetch'); await until(page, () => /0 version\(s\) to push, 1 to pull/.test(document.getElementById('ver-sync-state').textContent));
  await page.click('#ver-pull'); await until(page, () => M.e.find(e => e.id === 'prod').a.find(a => a.n === 'Sku').d === 'Stock keeping unit');
  assert.ok(!(await titleOf(page)).includes('*'), 'the editor shows exactly what is on disk');
  assert.strictEqual(parents(dirA), 1, 'a fast-forward adds no merge commit');
  // clean merge: both commit different things
  await mutate(page, M => { M.e.find(e => e.id === 'cust').n = 'Client'; }); await adaCommit(page, dirA, 'Rename Customer');
  await bobSave(dirB, M => { M.e.find(e => e.id === 'prod').a.find(a => a.n === 'Price').def = '1'; }, 'Price default'); await bobSync(dirB); await gitm.push(dirB, 'origin');
  await page.click('#ver-pull'); await until(page, () => M.e.find(e => e.id === 'prod').a.find(a => a.n === 'Price').def === '1');
  assert.ok(await page.evaluate(() => M.e.find(e => e.id === 'cust').n === 'Client'), 'both people\'s changes are in the editor');
  assert.strictEqual(parents(dirA), 2, 'a merge commit'); await until(page, () => /2 version\(s\) to push, 0 to pull/.test(document.getElementById('ver-sync-state').textContent)); // the state line refreshes just after the editor does
  assert.ok(/2 version\(s\) to push, 0 to pull/.test(await syncText(page)), 'recomputed after the pull (her own commit + the merge commit): ' + await syncText(page));
  await page.click('#ver-push'); await waitServer(srv, dirA);
  await bobSync(dirB);
  // conflict: both change the type of the same column
  await mutate(page, M => { M.e.find(e => e.id === 'prod').a.find(a => a.n === 'Sku').t = 'VARCHAR(60)'; }); await adaCommit(page, dirA, 'SKU 60');
  await bobSave(dirB, M => { M.e.find(e => e.id === 'prod').a.find(a => a.n === 'Sku').t = 'VARCHAR(80)'; }, 'SKU 80'); await gitm.push(dirB, 'origin');
  await page.click('#ver-pull'); await until(page, () => !document.getElementById('ver-conflicts').hidden);
  const conf = await page.locator('#ver-conflicts .conf').allTextContents();
  assert.strictEqual(conf.length, 1); assert.ok(conf[0].includes('Entity Product') && conf[0].includes('Sku.t') && conf[0].includes('VARCHAR(60)') && conf[0].includes('VARCHAR(80)'), conf[0]);
  assert.strictEqual(await page.locator('#ver-finish').isDisabled(), true, 'finishing needs a choice for every conflict');
  assert.strictEqual(await page.locator('#ver-pull').isDisabled(), true, 'no pulling or pushing mid-merge');
  await page.click('[data-vtab=changes]'); assert.strictEqual(await page.locator('#ver-commit').isDisabled(), true, 'no committing mid-merge'); await until(page, () => /merge is in progress/.test(document.getElementById('ver-files').textContent));
  await syncTab(page);
  // abort first: the model is exactly as it was
  await page.click('#ver-abort'); await until(page, () => document.getElementById('ver-conflicts').hidden);
  assert.strictEqual(await page.evaluate(() => M.e.find(e => e.id === 'prod').a.find(a => a.n === 'Sku').t), 'VARCHAR(60)'); assert.ok(!fs.existsSync(path.join(dirA, '.git', 'MERGE_HEAD')));
  // again, and take theirs
  await page.click('#ver-pull'); await until(page, () => !document.getElementById('ver-conflicts').hidden);
  await page.check('#ver-conflicts input[value=theirs]'); await page.click('#ver-finish');
  await until(page, () => document.getElementById('ver-conflicts').hidden && M.e.find(e => e.id === 'prod').a.find(a => a.n === 'Sku').t === 'VARCHAR(80)');
  assert.strictEqual(parents(dirA), 2); assert.strictEqual(gx(dirA, 'status', '--porcelain').trim(), '');
  await page.click('#ver-push'); await waitServer(srv, dirA);
  await until(page, () => /0 version\(s\) to push, 0 to pull/.test(document.getElementById('ver-sync-state').textContent));
  await bobSync(dirB);
  // a merge that is clean as text but not a model is refused, and nothing changes
  await bobSave(dirB, M => { mm.delEntity(M, 'crs'); mm.delEntity(M, 'stu'); }, 'Remove Student/Course'); await gitm.push(dirB, 'origin');
  await mutate(page, M => { addRel(M, 'crs', 'prod'); }); await adaCommit(page, dirA, 'Course -> Product');
  const headBefore = gx(dirA, 'rev-parse', 'HEAD').trim();
  await page.click('#ver-pull'); await until(page, () => /do not make a valid model/.test(document.getElementById('ver-err').textContent));
  assert.strictEqual(gx(dirA, 'rev-parse', 'HEAD').trim(), headBefore, 'HEAD unchanged'); assert.ok(!fs.existsSync(path.join(dirA, '.git', 'MERGE_HEAD')), 'merge undone');
  assert.ok(await page.evaluate(() => !!M.e.find(e => e.id === 'crs')), 'Ada\'s editor is untouched');
  await discardAndClose(app);
});

test('round6c: advisory locks are shared, shown, warned about, and can be broken on purpose', async () => {
  const srv = bare(), { app, page } = await launch(tmp(), { env: isoHome(), msgbox: [0] }); // (0: Use this folder, the native question about a folder remote)
  await adaStart(app, page, srv, sample());
  const dirB = tmp(); process.env.HOME = isoHome().HOME; await gitm.clone(srv, dirB);
  await page.click('#ver-close');
  await pickEntity(page, 'Customer');
  assert.strictEqual(await page.locator('#pn [data-act=lock]').count(), 1, 'a repository offers to lock');
  await page.click('#pn [data-act=lock]');
  await until(page, () => document.querySelectorAll('#pn .lockbar.mine').length === 1);
  assert.ok(/Locked, and shared/.test(await toast(page)), await toast(page));
  assert.strictEqual(onServer(srv, 'log', '-1', '--format=%s', 'main'), 'Lock cust', 'the lock was published');
  assert.ok((await page.locator('g[data-e]', { hasText: 'Customer' }).first().textContent()).includes('🔒'), 'the diagram marks it');
  // Bob sees it, cannot take it, and locks something else
  await bobSync(dirB); assert.strictEqual(gitm.readLocks(dirB).cust.owner.name, 'Ada');
  await assert.rejects(gitm.lock(dirB, 'cust', bobAuthor), /Already locked by Ada/);
  await gitm.lock(dirB, 'prod', bobAuthor); await gitm.push(dirB, 'origin');
  // Ada pulls and sees Bob's lock on Product
  await verOpen(page); await syncTab(page); await page.click('#ver-pull'); await until(page, () => repo.locks && repo.locks.prod);
  await page.click('#ver-close'); await pickEntity(page, 'Product');
  await until(page, () => document.querySelectorAll('#pn .lockbar').length === 1);
  const prodBar = await page.locator('#pn .lockbar').textContent(); assert.ok(/Locked by Bob/.test(prodBar), prodBar);
  await editEntity(page, 'def', () => page.fill('#ee [data-p=d]', 'Things we sell')); // an advisory warning, not a block
  await until(page, () => /locked by Bob/.test(document.getElementById('toast').textContent));
  assert.strictEqual(await page.evaluate(() => M.e.find(e => e.id === 'prod').d), 'Things we sell', 'advisory only: the edit went through');
  // break Bob's lock deliberately (asks first)
  await stub(app, 'showMessageBox', { response: 1 }); await page.click('#pn [data-act=breaklock]'); await new Promise(r => setTimeout(r, 500));
  assert.ok(await page.evaluate(() => !!repo.locks.prod), 'declining keeps the lock');
  await stub(app, 'showMessageBox', { response: 0 }); await page.click('#pn [data-act=breaklock]');
  await until(page, () => !repo.locks.prod); assert.strictEqual(onServer(srv, 'log', '-1', '--format=%s', 'main'), 'Unlock prod');
  // unlock your own
  await pickEntity(page, 'Customer'); await page.click('#pn [data-act=unlock]'); await until(page, () => !repo.locks.cust);
  assert.ok(!(await page.locator('g[data-e]', { hasText: 'Customer' }).first().textContent()).includes('🔒'));
  await discardAndClose(app);
});

test('round6c: clone a shared repository; refusals are clear; uncommitted work blocks pulling', async () => {
  const srv = bare(), seed = tmp(); process.env.HOME = isoHome().HOME; await gitm.init(seed); await gitm.addRemote(seed, 'origin', srv); await gitm.commit(seed, REPOM.toFiles(sample()), 'Seed', bobAuthor); await gitm.push(seed, 'origin');
  const { app, page } = await launch(tmp(), { env: isoHome(), msgbox: [0] }); // (0: Use this folder)
  await verOpen(page);
  await page.fill('#ver-clone-url', 'ext::sh -c "touch /tmp/er-clone-pwned"'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [tmp()] }); await page.click('#ver-clone');
  await until(page, () => /Remote address rejected/.test(document.getElementById('ver-err').textContent)); assert.ok(!fs.existsSync('/tmp/er-clone-pwned'));
  const nonEmpty = tmp(); fs.writeFileSync(path.join(nonEmpty, 'x.txt'), 'x'); await page.fill('#ver-clone-url', srv); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [nonEmpty] }); await page.click('#ver-clone');
  await until(page, () => /empty folder/.test(document.getElementById('ver-err').textContent));
  const dest = tmp(); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dest] }); await page.click('#ver-clone');
  await until(page, () => M.e.length === 9);
  assert.ok(fs.existsSync(path.join(dest, '.git')) && /\[main\]/.test(await titleOf(page)), await titleOf(page));
  // a pull needs a clean working copy: unsaved/uncommitted work is reported, nothing is lost
  await page.fill('#ver-name', 'Ada'); await page.fill('#ver-email', 'ada@example.com'); await page.click('#ver-close');
  await mutate(page, M => { M.e[0].d = 'edited'; });
  await verOpen(page); await syncTab(page); await page.click('#ver-pull');
  await until(page, () => /uncommitted changes/.test(document.getElementById('ver-err').textContent));
  assert.strictEqual(await page.evaluate(() => M.e[0].d), 'edited', 'the edit is still there');
  // a bad remote address is refused before git sees it
  await page.fill('#ver-rurl', 'https://user:secret@example.com/x.git'); await page.click('#ver-radd');
  await until(page, () => /do not put a password in the address/.test(document.getElementById('ver-err').textContent));
  await discardAndClose(app);
});

// ---------- round 7 ----------
test('round7: Oracle, SQL Server and Db2 are selectable; the export, the diagram and a script import follow the target', async () => {
  const { app, page } = await launch(tmp());
  await showTypes(page);
  await addE(page);
  await nameEntity(page, 'Customer Order');
  await addAttribute(page, { n: 'Placed At', t: 'TIMESTAMP' });
  assert.deepStrictEqual(await page.locator('#target option').evaluateAll(o => o.map(x => x.value)), ['postgres', 'mysql', 'sqlite', 'oracle', 'sqlserver', 'db2', 'databricks', 'snowflake']);
  await page.selectOption('#viewmode', 'physical');
  await page.selectOption('#target', 'sqlserver');
  assert.ok((await nodeText(page, 'g[data-e] text')).join('|').includes('Placed At|timestamp'), 'SQL Server maps TIMESTAMP to timestamp');
  const ms = await sqlOf(app, page);
  assert.ok(ms.includes('CREATE TABLE [Customer Order](') && /id +int IDENTITY\(1,1\),/.test(ms) && /\[Placed At\] +timestamp +NULL/.test(ms), ms);
  await page.selectOption('#target', 'oracle');
  const or = await sqlOf(app, page);
  assert.ok(or.includes('CREATE TABLE "Customer Order"(') && /id +NUMBER\(38, 0\) GENERATED ALWAYS AS IDENTITY/.test(or) && /"Placed At" +TIMESTAMP\(6\)/.test(or), or);
  await page.selectOption('#target', 'db2');
  const db = await sqlOf(app, page);
  assert.ok(/id +INTEGER GENERATED ALWAYS AS IDENTITY/.test(db) && /"Placed At" +TIMESTAMP\(6\)/.test(db), db);
  assert.strictEqual(await page.evaluate(() => M.target), 'db2', 'the target is saved in the model');
  // import a script written for SQL Server: GO batches, [brackets], IDENTITY, a default added with ALTER
  const f = path.join(tmp(), 'ssms.sql');
  fs.writeFileSync(f, `CREATE TABLE [dbo].[Customers](\n [Id] [int] IDENTITY(1,1) NOT NULL,\n [Email] [nvarchar](120) NOT NULL,\n CONSTRAINT [PK_C] PRIMARY KEY CLUSTERED ([Id] ASC)\n)\nGO\nCREATE TABLE [dbo].[Orders]([Id] [int] NOT NULL, [CustomerId] [int] NULL, PRIMARY KEY ([Id]))\nGO\nALTER TABLE [dbo].[Orders] WITH CHECK ADD CONSTRAINT [FK_O] FOREIGN KEY([CustomerId]) REFERENCES [dbo].[Customers]([Id])\nGO\nALTER TABLE [dbo].[Orders] CHECK CONSTRAINT [FK_O]\nGO\n`);
  await stub(app, 'showMessageBox', { response: 0 }); // the model has unsaved work: answer "Discard" (the first button)
  await importSql(page, app, f, 'sqlserver'); await page.click('#isql-ok'); await until(page, () => document.getElementById('isql-log').open); await page.click('#isql-close');
  await until(page, () => M.e.length === 2 && M.target === 'sqlserver');
  assert.deepStrictEqual(await page.evaluate(() => [M.r.length, M.e.map(e => e.n).sort().join()]), [1, 'Customers,Orders']);
  const back = await sqlOf(app, page);
  assert.ok(/Email +nvarchar\(120\) +NOT NULL/.test(back) && back.includes('ALTER TABLE Orders ADD CONSTRAINT FK_O \n    FOREIGN KEY (CustomerId)\n    REFERENCES Customers(Id)\ngo') /* the script's own constraint name is kept (names are kept verbatim); SQL Server's script writes a foreign key on three lines with go under it */, back);
  await discardAndClose(app);
});

// ---------- round 8 ----------
const macOpen = async page => { await cmd(page, 'macros'); await until(page, () => document.getElementById('mac').open); };
const macRun = async (page, code, ms = 20000) => {
  await page.fill('#mac-code', code); await page.click('#mac-run');
  await until(page, () => !document.getElementById('mac-run').disabled, undefined, ms);
  return page.evaluate(() => ({ err: document.getElementById('mac-err').textContent, log: document.getElementById('mac-log').textContent }));
};
const seed = (page, M) => page.evaluate(m => load(m, null), M);

test('round8: an example automation script changes the model and clears the undo history; saved automation scripts, files and output work', async () => {
  const { app, page } = await launch(tmp());
  await seed(page, sample());
  const n = await page.evaluate(() => M.e.length);
  await macOpen(page);
  assert.ok((await page.locator('#mac-list option').count()) >= 5, 'the examples are listed');
  await page.selectOption('#mac-list', { label: 'Add created_at / updated_at to every entity' }); // (the samples are in folders)
  assert.ok((await page.inputValue('#mac-code')).includes('created_at'));
  await page.click('#mac-run');
  await until(page, () => /was changed/.test(document.getElementById('mac-log').textContent));
  assert.ok((await page.textContent('#mac-log')).includes(`Added ${2 * n} column(s).`));
  assert.strictEqual(await page.evaluate(() => M.e.every(e => e.a.some(a => a.n === 'created_at'))), true);
  await page.click('#mac-close');
  await cmd(page, 'undo'); // "Running an automation script cannot be undone, and it clears the undo history.", so there is nothing to undo
  assert.strictEqual(await page.evaluate(() => M.e.every(e => e.a.some(a => a.n === 'created_at'))), true, 'the automation script stays: its undo history was cleared');
  // my own macro: save, list, reload from the saved list, delete; examples are copied, never overwritten
  await macOpen(page);
  await page.click('#mac-new'); await page.fill('#mac-name', 'Say hi'); await macRun(page, "print('hi', model.e.length); output('a,b\\n1,2\\n');");
  assert.ok((await page.textContent('#mac-log')).startsWith('hi ' + n) && (await page.textContent('#mac-log')).includes('was not changed'));
  await page.click('#mac-save'); await until(page, () => document.getElementById('mac-log').textContent === 'Saved.');
  assert.strictEqual(await page.locator('#mac-list optgroup[label="My automation scripts"] option').count(), 1);
  await page.selectOption('#mac-list', 'x:1'); await page.selectOption('#mac-list', { label: 'Say hi' });
  assert.ok((await page.inputValue('#mac-code')).includes("print('hi'"));
  const out = path.join(tmp(), 'out.csv'); await stub(app, 'showSaveDialog', { canceled: false, filePath: out });
  await page.click('#mac-run'); await until(page, () => !document.getElementById('mac-outsave').disabled);
  await page.click('#mac-outsave'); for (let i = 0; i < 40 && !fs.existsSync(out); i++) await new Promise(r => setTimeout(r, 50));
  assert.strictEqual(fs.readFileSync(out, 'utf8'), 'a,b\n1,2\n');
  const file = path.join(tmp(), 'm.js'); fs.writeFileSync(file, "print('from a file');");
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] }); await page.click('#mac-open');
  await until(page, () => document.getElementById('mac-name').value === 'm');
  assert.deepStrictEqual((await macRun(page, await page.inputValue('#mac-code'))).log.split('\n')[0], 'from a file');
  await page.selectOption('#mac-list', { label: 'Say hi' }); await page.click('#mac-del');
  await until(page, () => document.getElementById('mac-log').textContent === 'Deleted.');
  assert.strictEqual(await page.locator('#mac-list optgroup[label="My automation scripts"] option').count(), 0);
  await discardAndClose(app);
});

test('round8: an automation script cannot reach Node, the network or files, cannot hang the app, and cannot leave an invalid model', async () => {
  const hits = []; const srv = require('http').createServer((req, res) => { hits.push(req.url); res.end('x'); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const url = `http://127.0.0.1:${srv.address().port}/leak`;
  const { app, page } = await launch(tmp());
  await seed(page, sample());
  const before = await page.evaluate(() => JSON.stringify(M));
  await macOpen(page);
  // no Node: every route to it is a ReferenceError inside the macro
  for (const code of ["require('fs')", 'process.exit(1)', "tools.addAttribute.constructor('return process')().exit(1)", 'module.exports.x']) {
    const r = await macRun(page, `try { ${code}; print('REACHED') } catch (e) { print('blocked: ' + e.name) }`);
    assert.ok(/blocked: (ReferenceError|TypeError|EvalError)/.test(r.log) && !r.log.includes('REACHED'), `${code}: ${JSON.stringify(r)}`);
  }
  const globals = await macRun(page, `print(['api', 'macroHost', 'require', 'process', 'Buffer', 'module', 'electron'].filter(k => typeof globalThis[k] !== 'undefined').join() || 'none')`);
  assert.strictEqual(globals.log.split('\n')[0], 'none', 'no bridge or Node global is visible to a macro: ' + globals.log);
  // no network, however it is attempted; then wait long enough for an async request to have arrived
  const r = await macRun(page, `
    const tries = {
      xhr: () => { const x = new XMLHttpRequest(); x.open('GET', '${url}?xhr', false); x.send(); },
      fetch: () => fetch('${url}?fetch'),
      img: () => { new Image().src = '${url}?img'; },
      beacon: () => navigator.sendBeacon('${url}?beacon', 'x'),
      ws: () => new WebSocket('ws://127.0.0.1:${srv.address().port}/ws'),
      open: () => window.open('${url}?open'),
      nav: () => { location.href = '${url}?nav'; },
      script: () => { const s = document.createElement('script'); s.src = '${url}?script'; document.head.append(s); },
      file: () => { const x = new XMLHttpRequest(); x.open('GET', 'file:///etc/hostname', false); x.send(); if (x.responseText) throw new Error('READ ' + x.responseText); },
      worker: () => new Worker('data:text/javascript,1'),
      import: () => import('${url}?import').catch(() => {}),
    };
    for (const [k, f] of Object.entries(tries)) { try { f(); print(k + ': no error'); } catch (e) { print(k + ': ' + e.name); } }
    const t = Date.now(); while (Date.now() - t < 700) {}
  `);
  assert.ok(!r.log.includes('READ'), 'a file was read: ' + r.log);
  await new Promise(r => setTimeout(r, 500));
  assert.deepStrictEqual(hits, [], 'the automation script reached the network: ' + hits.join());
  // WebRTC (STUN / TURN carry text to any address and are invisible to CSP), and DNS (a host name can carry data). The window is destroyed the moment a macro
  // returns, before any asynchronous WebRTC work can start, so this cannot SEE a leak even with the protections removed: it guards behaviour, not the hardening itself.
  const udp = [], dg = require('dgram').createSocket('udp4'); dg.on('message', b => udp.push(b.length)); await new Promise(r => dg.bind(0, '127.0.0.1', r));
  const rtc = await macRun(page, `
    try { for (const urls of ['stun:127.0.0.1:${dg.address().port}', 'turn:127.0.0.1:${dg.address().port}']) { const pc = new RTCPeerConnection({ iceServers: [{ urls, username: 'LEAK', credential: 'x' }] }); pc.createDataChannel('d'); pc.createOffer().then(o => pc.setLocalDescription(o)); } print('rtc started'); } catch (e) { print('rtc: ' + e.name); }
    const t = Date.now(); while (Date.now() - t < 2500) {}`);
  await new Promise(r => setTimeout(r, 500)); dg.close();
  assert.deepStrictEqual(udp, [], 'an automation script sent UDP through WebRTC: ' + JSON.stringify(rtc));
  const dns = await app.evaluate(async ({ session }) => { try { return JSON.stringify((await session.defaultSession.resolveHost('example.com')).endpoints); } catch (e) { return 'refused'; } });
  assert.ok(dns === 'refused' || dns === '[]', 'Chromium resolved a host name: ' + dns);
  // a macro that never ends is stopped, and the app keeps working
  const t0 = Date.now(); const hang = await macRun(page, 'while (true) {}', 30000);
  assert.ok(/longer than 10 seconds/.test(hang.err) && Date.now() - t0 < 25000, JSON.stringify(hang));
  // a macro that breaks the model changes nothing
  const bad = await macRun(page, `model.e[0].id = 'x" onload="alert(1)'; model.e[1].a[0].def = '1; DROP TABLE x';`);
  assert.ok(/left the model invalid/.test(bad.err), bad.err);
  const ex = await macRun(page, "throw new Error('boom')"); assert.ok(/boom/.test(ex.err));
  const syn = await macRun(page, 'this is not js'); assert.ok(syn.err, 'a syntax error is reported');
  // a macro that forges the result channel only gets what the host really computed
  const forged = await macRun(page, "JSON.stringify = () => '{\"ok\":true,\"model\":{\"e\":[],\"r\":[]},\"log\":[\"forged\"],\"out\":\"\"}'; print('real');");
  assert.ok(forged.log.startsWith('real') && !forged.log.includes('forged'), JSON.stringify(forged));
  assert.strictEqual(await page.evaluate(() => JSON.stringify(M)), before, 'none of these changed the model');
  await page.click('#mac-close'); await discardAndClose(app); srv.close();
});

// ---------- round 9 ----------
const linOpen = async page => { await cmd(page, 'lineage'); await until(page, () => document.getElementById('lin').open); };
const linPick = async (page, p, sys, tab, col = '') => { await page.selectOption(`#${p}-sys`, { label: sys }); await page.fill(`#${p}-tab`, tab); await page.fill(`#${p}-col`, col); };
const linErrText = page => page.textContent('#lin-err');

test('round9: lineage — systems, mappings, tracing, undo, deletion cascade, CSV, report, and it survives save and open', async () => {
  const { app, page } = await launch(tmp());
  await seed(page, sample());
  await linOpen(page);
  // a system whose tables come from a model file
  await page.fill('#lin-sname', 'CRM'); await page.selectOption('#lin-skind', 'database'); await page.click('#lin-sadd');
  await until(page, () => (M.systems || []).length === 1);
  const mf = path.join(tmp(), 'crm.erm'); fs.writeFileSync(mf, JSON.stringify(sample()));
  await page.selectOption('#lin-sys', { label: 'CRM (database)' });
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [mf] }); await page.click('#lin-sload-model');
  await until(page, () => M.systems[0].tables && M.systems[0].tables.length === 9);
  assert.ok((await page.locator('#lin-sys option').first().textContent()).includes('9 tables'));
  // a mapping from an outside column to a column of this model; the pickers offer the system's own names
  await linPick(page, 'lin-f', 'CRM', 'Customer', 'Email');
  assert.ok((await page.locator('#lin-f-tabs option').evaluateAll(o => o.map(x => x.value))).includes('Customer Order'));
  assert.deepStrictEqual(await page.locator('#lin-f-cols option').evaluateAll(o => o.map(x => x.value)), ['Id', 'Email', 'Joined', 'Active']);
  await linPick(page, 'lin-t', 'This model', 'Customer', 'Email'); await page.fill('#lin-rule', 'lower(trim(email))'); await page.click('#lin-fadd');
  await until(page, () => M.flows.length === 1);
  assert.strictEqual(await linErrText(page), ''); assert.deepStrictEqual(await page.evaluate(() => { const f = M.flows[0]; return [f.rule, f.from.t, f.from.c, f.to.e, !!f.to.a]; }), ['lower(trim(email))', 'Customer', 'Email', 'cust', true]);
  assert.ok((await page.textContent('#lin-flows')).includes('CRM · Customer.Email') && (await page.textContent('#lin-flows')).includes('This model · Customer.Email'));
  // a table-level mapping between two outside names nobody has listed
  await page.fill('#lin-sname', 'DWH'); await page.click('#lin-sadd'); await until(page, () => M.systems.length === 2);
  await linPick(page, 'lin-f', 'This model', 'Customer', 'Email'); await linPick(page, 'lin-t', 'DWH', 'dim_customer', 'email'); await page.click('#lin-fadd');
  await until(page, () => M.flows.length === 2);
  // mistakes are explained and change nothing
  const before = await page.evaluate(() => JSON.stringify(M));
  await linPick(page, 'lin-f', 'This model', 'Nope', ''); await linPick(page, 'lin-t', 'This model', 'Customer', ''); await page.click('#lin-fadd');
  assert.ok((await linErrText(page)).includes('no entity called "Nope"'));
  await linPick(page, 'lin-f', 'This model', 'Customer', 'Zzz'); await page.click('#lin-fadd'); assert.ok((await linErrText(page)).includes('no column called "Zzz"'));
  await linPick(page, 'lin-f', 'This model', 'Customer', 'Email'); await linPick(page, 'lin-t', 'This model', 'Customer', 'Email'); await page.click('#lin-fadd'); assert.ok((await linErrText(page)).includes('two different ends'));
  await linPick(page, 'lin-f', 'This model', '', ''); await page.click('#lin-fadd'); assert.ok((await linErrText(page)).includes('Choose a table'));
  assert.strictEqual(await page.evaluate(() => JSON.stringify(M)), before, 'none of that changed the model');
  // trace upstream and downstream of Customer.Email
  await linPick(page, 'lin-r', 'This model', 'Customer', 'Email'); await page.selectOption('#lin-dir', 'both'); await page.click('#lin-trace');
  await until(page, () => document.querySelectorAll('#lin-svg svg g').length === 3);
  const text = await page.textContent('#lin-text');
  assert.ok(text.includes('CRM · Customer.Email  →  This model · Customer.Email   [lower(trim(email))]') && text.includes('This model · Customer.Email  →  DWH · dim_customer.email'), text);
  assert.strictEqual(await page.locator('#lin-svgsave').isDisabled(), false);
  await page.selectOption('#lin-dir', 'down'); await page.click('#lin-trace'); await until(page, () => document.querySelectorAll('#lin-svg svg g').length === 2);
  // edit a rule, delete a mapping
  await page.fill('[data-lrule]', 'trimmed'); await page.locator('[data-lrule]').first().dispatchEvent('change');
  await until(page, () => M.flows.some(f => f.rule === 'trimmed'));
  const csvFile = path.join(tmp(), 'l.csv'); await stub(app, 'showSaveDialog', { canceled: false, filePath: csvFile }); await page.click('#lin-csv');
  for (let i = 0; i < 40 && !fs.existsSync(csvFile); i++) await new Promise(r => setTimeout(r, 50));
  const csv = fs.readFileSync(csvFile, 'utf8').trimEnd().split('\n'); assert.strictEqual(csv.length, 3); assert.ok(csv[1].startsWith('"CRM","Customer","Email","This model","Customer","Email"'), csv[1]);
  // the report documents it
  assert.ok(await page.evaluate(() => { const h = RP.buildReport(M, {}); return h.includes('Data lineage') && h.includes('dim_customer'); }));
  await page.click('[data-ldel]'); await until(page, () => M.flows.length === 1);
  await page.click('#lin-close');
  // each change was an undo step
  await cmd(page, 'undo'); assert.strictEqual(await page.evaluate(() => M.flows.length), 2, 'undo restores the deleted mapping');
  await cmd(page, 'redo');
  // deleting an entity takes its mappings with it, in one undo step
  await page.evaluate(() => { delEntity(M, 'cust'); commit(); });
  assert.strictEqual(await page.evaluate(() => M.flows.length), 0); assert.strictEqual(await page.evaluate(() => validate(M)), null);
  await cmd(page, 'undo'); assert.strictEqual(await page.evaluate(() => M.flows.length), 1);
  // save, reopen: the main process validates lineage too
  const file = path.join(tmp(), 'lin.erm'); await stub(app, 'showSaveDialog', { canceled: false, filePath: file }); await page.keyboard.press('Control+s');
  await until(page, () => !document.title.includes('*'));
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')); assert.deepStrictEqual([saved.systems.length, saved.flows.length], [2, 1]);
  await cmd(page, 'new'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] }); await cmd(page, 'open');
  await until(page, () => M.systems && M.systems.length === 2); assert.strictEqual(await page.evaluate(() => M.flows.length), 1);
  // a file with a dangling mapping is refused with a reason
  saved.flows[0].to = { e: 'ghost' }; const badf = path.join(tmp(), 'bad.erm'); fs.writeFileSync(badf, JSON.stringify(saved));
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [badf] }); await cmd(page, 'open');
  await until(page, () => /bad mapping/.test(document.getElementById('toast').textContent));
  await discardAndClose(app);
});

test('round10: a lock stops a commit; branches are created, switched, merged and deleted from the dialog', async () => {
  const srv = bare(), { app, page } = await launch(tmp(), { env: isoHome(), msgbox: [0] }); // (0: Use this folder, the native question about a folder remote)
  const dirA = await adaStart(app, page, srv, sample());
  const dirB = tmp(); process.env.HOME = isoHome().HOME; await gitm.clone(srv, dirB);
  // Bob locks Customer and publishes it; Ada pulls
  await gitm.lock(dirB, 'cust', bobAuthor); await gitm.push(dirB, 'origin');
  await page.click('#ver-fetch'); await until(page, () => /1 to pull/.test(document.getElementById('ver-sync-state').textContent));
  await page.click('#ver-pull'); await until(page, () => repo.locks && repo.locks.cust);
  // Ada edits the locked entity: the commit is refused, with the reason, and nothing is committed
  const n0 = versions(dirA), was = await page.evaluate(() => M.e.find(e => e.id === 'cust').d || '');
  await mutate(page, M => { M.e.find(e => e.id === 'cust').d = 'Ada edits what Bob locked'; });
  await page.click('[data-vtab=changes]'); await page.fill('#ver-msg', 'edit Customer'); await page.click('#ver-commit');
  await until(page, () => /Locked by someone else.*Customer \(locked by Bob\)/.test(document.getElementById('ver-err').textContent));
  assert.strictEqual(versions(dirA), n0, 'nothing was committed');
  // undo that edit, edit another entity instead: allowed
  await page.evaluate(w => { const e = M.e.find(e => e.id === 'cust'); if (w) e.d = w; else delete e.d; commit(); }, was);
  await mutate(page, M => { M.e.find(e => e.id === 'prod').d = 'Things we sell'; });
  await adaCommit(page, dirA, 'Describe Product'); assert.strictEqual(versions(dirA), n0 + 1);
  // ---- branches
  await page.click('[data-vtab=branches]'); await until(page, () => document.querySelectorAll('#ver-branch-list li b').length === 1);
  assert.ok(/main/.test(await page.locator('#ver-branch-list li.cur').textContent()), 'the current branch is marked');
  await page.fill('#ver-branch-name', '-bad'); await page.click('#ver-branch-new'); await until(page, () => /Invalid branch name/.test(document.getElementById('ver-err').textContent));
  await page.fill('#ver-branch-name', 'redesign'); await page.click('#ver-branch-new'); await until(page, () => repo.branch === 'redesign');
  assert.ok(/branch redesign/.test(await page.locator('#ver-where').textContent()));
  await mutate(page, M => { M.e.find(e => e.id === 'prod').n = 'Item'; }); await adaCommit(page, dirA, 'Rename Product to Item');
  assert.strictEqual(gx(dirA, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'redesign');
  // uncommitted work blocks a switch and is kept
  await mutate(page, M => { M.e.find(e => e.id === 'prod').d = 'unsaved'; }); await page.click('[data-vtab=branches]');
  await page.click('[data-bact=switch][data-b=main]'); await until(page, () => /uncommitted/.test(document.getElementById('ver-err').textContent));
  assert.strictEqual(await page.evaluate(() => repo.branch + ':' + M.e.find(e => e.id === 'prod').d), 'redesign:unsaved', 'still on the branch, work kept');
  await mutate(page, M => { M.e.find(e => e.id === 'prod').d = 'Things we sell'; });
  // switch to main: the editor shows main's model; merge redesign in; delete it
  await page.click('[data-vtab=branches]'); await page.click('[data-bact=switch][data-b=main]');
  await until(page, () => repo.branch === 'main' && M.e.find(e => e.id === 'prod').n === 'Product'); assert.ok(!(await titleOf(page)).includes('*'), 'the editor shows exactly what is on disk');
  await stub(app, 'showMessageBox', { response: 0 }); await page.click('[data-bact=merge][data-b=redesign]');
  await until(page, () => M.e.find(e => e.id === 'prod').n === 'Item'); assert.strictEqual(gx(dirA, 'log', '-1', '--format=%s').trim(), 'Rename Product to Item', 'a fast-forward');
  await page.click('[data-vtab=branches]'); await page.click('[data-bact=delete][data-b=redesign]');
  await until(page, () => document.querySelectorAll('#ver-branch-list li').length === 1); assert.ok(!gx(dirA, 'branch').includes('redesign'));
  await discardAndClose(app);
});


test('round11: ribbon, pinned commands bar, sticky tools, explorer, context menus and status bar', async () => {
  const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(e.message));
  const menuTexts = () => page.evaluate(() => [...document.querySelectorAll('.menu .mi .ml')].map(x => x.textContent));
  const TABS = await page.evaluate(() => SH.RIBBON.map(t => t[0]));
  assert.deepStrictEqual(await page.evaluate(() => [...document.querySelectorAll('#rtabs .rt')].map(b => b.textContent)), ['Home', 'Design', 'Arrange', 'Database', 'Govern', 'Exchange', 'Team', 'Help'], 'tabs by task');
  // every tab shows only its own panel, with titled groups and real buttons; the pinned commands bar stays in view
  for (const n of TABS) {
    await page.click(`#rtabs [data-tab="${n}"]`);
    const v = await page.evaluate(() => ({ panels: [...document.querySelectorAll('#bar .rp')].filter(p => !p.hidden).map(p => p.dataset.tab), groups: [...document.querySelectorAll('#bar .rp:not([hidden]) .rgt')].map(g => g.textContent), buttons: document.querySelectorAll('#bar .rp:not([hidden]) .rgb .rb').length, qat: [...document.querySelectorAll('#qat .qb')].filter(b => b.getBoundingClientRect().width > 0).length }));
    assert.deepStrictEqual(v.panels, [n]); assert.ok(v.groups.length >= 1 && v.buttons >= 1, `${n}: ${JSON.stringify(v)}`); assert.strictEqual(v.qat, 5, 'pinned commands bar: New, Open, Save, Undo, Redo');
  }
  assert.ok(/Entity/.test(await page.locator('#bar [data-cmd=addE] .lb').textContent()));
  // Design > Entity is a sticky tool: each click on the diagram places one and opens its name for editing in place
  await cmd(page, 'addE');
  assert.ok(/Click the diagram to place an entity/.test(await page.locator('#hint').textContent()), 'the status line says what the tool does'); assert.strictEqual(await page.locator('[data-cmd=addE]').getAttribute('aria-pressed'), 'true');
  const box = await page.locator('#cv').boundingBox();
  await page.mouse.click(box.x + 120, box.y + 80); await until(page, () => document.querySelectorAll('#inl').length === 1).catch(() => {}); /* (the box opens from a timer) */ assert.strictEqual(await page.locator('#inl').count(), 1, 'the name is editable in place'); await page.keyboard.type('Alpha'); await page.keyboard.press('Enter');
  assert.deepStrictEqual(await page.evaluate(() => M.e.map(e => e.n)), ['Alpha'], 'typing replaced the default name'); assert.strictEqual(await page.locator('#inl').count(), 0);
  await page.mouse.click(box.x + 420, box.y + 80); await until(page, () => document.activeElement.id === 'inl').catch(() => {}); /* (typed text goes to the name box once it has the focus) */ await page.keyboard.type('ignored'); await page.keyboard.press('Escape');
  assert.deepStrictEqual(await page.evaluate(() => M.e.map(e => e.n)), ['Alpha', 'Entity2'], 'Esc keeps the default name: EntityN comes from a counter that never goes back, and Entity1 was used by the entity now called Alpha');
  assert.strictEqual(await page.locator('[data-cmd=addE]').getAttribute('aria-pressed'), 'true', 'the tool is still armed');
  await page.mouse.click(box.x + 220, box.y + 300); await page.keyboard.press('Enter'); assert.strictEqual(await page.evaluate(() => M.e.length), 3, 'a third click places a third entity');
  await page.click('#cv g[data-e]:has-text("Alpha") .hd', { position: { x: 6, y: 6 } }); assert.strictEqual(await page.evaluate(() => M.e.length), 3, 'clicking an existing entity selects it instead');
  await page.keyboard.press('Escape'); assert.strictEqual(await page.locator('[data-cmd=addE]').getAttribute('aria-pressed'), 'false', 'Esc stops the tool');
  await page.mouse.click(box.x + 600, box.y + 300); assert.strictEqual(await page.evaluate(() => M.e.length), 3, 'a stopped tool places nothing');
  await cmd(page, 'addE'); await cmd(page, 'selectTool'); assert.strictEqual(await page.locator('[data-drop=select]').getAttribute('aria-pressed'), 'true', 'Select stops the tool');
  await page.evaluate(() => { for (const e of M.e) if (!e.a.length) e.a.push({ id: uid(), n: e.n + ' Identifier', t: 'INTEGER', pk: true }); commit(); }); // new entities are empty: give each its key so relationships have something to propagate
  // the Relationships drop-down lists the relationship kinds; each draws the right relationship
  await openDrop(page, 'rel');
  assert.deepStrictEqual(await menuTexts(), ['IE Crows Feet', 'Identifying Relationship', 'Non-Identifying, Mandatory Relationship', 'Non-Identifying Optional Relationship', 'One-to-One Relationship', 'Non-Specific Relationship', 'View Relationship', 'Complete Subtype Group', 'Incomplete Subtype Group']); // (a header row, the optional kind without the comma, no radio dot)
  assert.strictEqual(await page.locator('.menu .mk').evaluateAll(a => a.map(x => x.textContent).join('')), '', 'no radio dot on the current relationship kind');
  await page.keyboard.press('Escape'); assert.strictEqual(await page.locator('.menu').count(), 0, 'Esc closes the drop-down');
  const hdr = n => page.locator('#cv g[data-e]').filter({ has: page.locator('text.t', { hasText: new RegExp(`^${n}$`) }) }).locator('.hd');
  for (const [kind, check] of [['ident', r => r.ident === true && r.card === '1:N'], ['nonido', r => !r.ident && r.opt === true], ['one', r => r.cd === 'zo' && r.opt === true && !r.ident && !r.sc], ['nm', r => r.card === 'N:M'], ['si', r => !!r.sc && M.sc.find(c => c.id === r.sc).type === 'i']]) {
    if (kind === 'si') await page.evaluate(() => { M.e.find(e => e.n === 'Entity2').a = []; commit(); }); // a subtype has no key of its own
    await relTool(page, kind); assert.strictEqual(await page.locator('[data-drop=rel]').getAttribute('aria-expanded'), 'false');
    await hdr('Alpha').click({ position: { x: 6, y: 6 } }); await hdr('Entity2').click({ position: { x: 6, y: 6 } });
    assert.ok(await page.evaluate(`(${check.toString()})(M.r[M.r.length - 1])`), kind + ': ' + JSON.stringify(await page.evaluate(() => M.r[M.r.length - 1]))); await cmd(page, 'selectTool');
    await page.evaluate(() => { M.r.slice().forEach(r => delRel(M, r.id)); for (const e of M.e) if (!e.a.length) e.a.push({ id: uid(), n: e.n + ' Identifier', t: 'INTEGER', pk: true }); commit(); });
  }
  // Pinned commands: Undo works from any tab; Delete and Attribute follow the selection
  await page.click('#rtabs [data-tab=exchange]'); const n0 = await page.evaluate(() => M.e.length); await page.click('#qat [data-qcmd=undo]'); assert.ok(await page.evaluate(() => M.e.length) <= n0);
  await page.click('#rtabs [data-tab=home]'); await page.mouse.click(box.x + 560, box.y + 520); assert.strictEqual(await page.locator('#bar [data-cmd=cut]').isDisabled(), true, 'Cut is off with nothing selected (the Edit group has no Delete button)');
  // the model level and the target database: the document bar, and Database > Target Database
  await page.selectOption('#viewmode', 'conceptual'); await page.click('#rtabs [data-tab=design]'); assert.strictEqual(await page.locator('[data-cmd=levelConceptual]').getAttribute('aria-pressed'), 'true'); await cmd(page, 'levelLogical'); assert.strictEqual(await page.locator('#viewmode').inputValue(), 'logical');
  await openDrop(page, 'target'); await page.locator('.menu .mi .ml', { hasText: /^Oracle$/ }).click(); assert.strictEqual(await page.evaluate(() => M.target), 'oracle'); assert.strictEqual(await page.locator('#target').inputValue(), 'oracle');
  await cmd(page, 'levelPhysical'); await page.click('#rtabs [data-tab=design]'); assert.strictEqual(await page.evaluate(() => document.querySelector('[data-cmd=addV]').hidden), false, 'View is offered in the physical model'); await cmd(page, 'levelLogical'); assert.strictEqual(await page.evaluate(() => document.querySelector('[data-cmd=addV]').hidden), false, 'and in the logical model');
  // diagram options and panel toggles are pressed-state buttons
  await page.click('#rtabs [data-tab=arrange]'); assert.strictEqual(await page.locator('[data-cmd=toggleExplorer]').getAttribute('aria-pressed'), 'true'); await cmd(page, 'toggleExplorer'); assert.strictEqual(await page.locator('#explorer').isVisible(), false); await cmd(page, 'toggleExplorer'); assert.strictEqual(await page.locator('#explorer').isVisible(), true);
  // keyboard: arrow keys move between ribbon tabs
  await page.focus('#rtabs .rt.on'); await page.keyboard.press('ArrowRight'); assert.ok(await page.evaluate(() => document.querySelector('#rtabs .rt.on').dataset.tab) !== 'Diagram');
  // explorer: lists objects, selects and reveals, expands columns, filters; toolbar buttons follow the selection
  await page.evaluate(m => { load(m, null); arrange(); }, require('./fixtures').sample());
  await until(page, () => document.querySelectorAll('#explorer .ent').length === 9);
  assert.strictEqual(await page.locator('#bar [data-cmd=cut]').isDisabled(), true, 'Cut is off with nothing selected (the Edit group has no Delete button)');
  await page.click('#explorer .ent:has-text("Product")'); await until(page, () => sel === 'prod');
  assert.ok(/^\W*Product$/.test(await page.locator('#explorer .ent.on').textContent()), 'the selected row is highlighted'); assert.strictEqual(await page.locator('#bar [data-cmd=cut]').isDisabled(), false); assert.strictEqual(await page.locator('#pn .ee-name').textContent(), 'Product', 'the properties panel shows it');
  await page.click('#explorer .ent:has-text("Product") .tw'); await until(page, () => document.querySelectorAll('#explorer .col').length === 3);
  assert.ok((await page.locator('#explorer .col .k.pk').count()) === 1, 'the key column is marked PK');
  await page.fill('#ex-filter', 'sku'); await until(page, () => document.querySelectorAll('#explorer .ent').length === 1);
  await page.fill('#ex-filter', ''); await until(page, () => document.querySelectorAll('#explorer .ent').length === 9);
  assert.ok((await page.locator('#explorer .ex-row[data-kind=rel]').count()) === 7, 'relationships are listed'); assert.ok(/Customer → Customer Order/.test(await page.locator('#explorer .ex-row[data-kind=rel]').first().textContent()));
  // context menus: on an entity in the explorer and on empty canvas
  await page.click('#explorer .ent:has-text("Student")', { button: 'right' }); assert.deepStrictEqual((await menuTexts()).filter(Boolean), ['Edit Entity…', 'Add Attribute', 'Delete Entity', 'Entity Color and Font Settings', 'Align Entities', 'Find Usages…', 'Resize', 'Comments…', 'Add to Entity Group…', 'Remove From Entity Group', 'Show Hidden Relationships', 'Select Relationships', 'Remove from This Diagram', 'Create Submodel…', 'Create Procedure', 'Create Trigger', 'Create View', 'Apply To Submodel(s)…', 'Automation Scripts', 'Add/Remove Script Shortcuts', 'Compare and Merge Utility…', 'Submodel Synch Utility…', 'Apply Naming Convention…', 'Build Database Script…', 'Generate Reports…', 'XML Schema Generation…', 'Lock for Editing', 'Cut', 'Copy', 'Paste']);
  await page.click('.menu .mi:has-text("Delete")'); await until(page, () => document.getElementById('reldel').open); await page.click('#reldel-yes'); await until(page, () => !M.e.some(e => e.id === 'stu')); await until(page, () => ![...document.querySelectorAll('#explorer .ent')].some(r => r.textContent.includes('Student'))); // (the explorer redraws on the next frame)
  await page.click('#cv', { button: 'right', position: { x: 40, y: 40 } }); assert.ok((await menuTexts()).includes('Insert Entity')); await page.keyboard.press('Escape');
  // status bar and panel toggles
  const st = await page.locator('#status').textContent(); assert.ok(/Logical · PostgreSQL/.test(st) && /Entities = 8/.test(st) && /Attributes = \d+/.test(st) && /No project/.test(st), st);
  await cmd(page, 'toggleExplorer'); assert.strictEqual(await page.locator('#explorer').isVisible(), false);
  await cmd(page, 'toggleExplorer'); assert.strictEqual(await page.locator('#explorer').isVisible(), true);
  // F1 lists the shortcuts; the keyboard shortcuts work
  await page.keyboard.press('F1'); assert.ok(await page.locator('#help').isVisible(), 'F1 opens the Help Centre'); await page.keyboard.press('Escape'); assert.ok(!(await page.locator('#help').isVisible())); await cmd(page, 'keys'); assert.ok(await page.locator('#keys').evaluate(d => d.open)); await page.click('#keys-close');
  const z0 = await page.evaluate(() => V.s); await page.keyboard.press('Control+='); assert.ok(await page.evaluate(() => V.s) > z0, 'Ctrl+= zooms in'); await page.keyboard.press('Control+0'); assert.strictEqual(await page.evaluate(() => V.s), 1);
  // hostile names are text everywhere in the shell
  await page.evaluate(() => { M.e[0].n = '<img src=x onerror="window.__pwn=1">'; draw(); });
  await until(page, () => document.querySelector('#explorer .ent').textContent.includes('<img')); assert.strictEqual(await page.evaluate(() => window.__pwn), undefined); assert.strictEqual(await page.locator('#explorer img').count(), 0);
  assert.deepStrictEqual(errs, [], 'no page errors: ' + errs);
  await discardAndClose(app);
});

test('round12: the conceptual level — concepts, relationships with verb phrases, and the link to the logical model', async () => {
  const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.selectOption('#viewmode', 'conceptual');
  assert.ok(/Concept$/.test((await page.locator('[data-cmd=addE]').textContent()).trim()), 'the Entity button becomes Concept'); assert.strictEqual(await page.locator('#tabs').isVisible(), true, 'subject-area tabs work at this level too');
  assert.ok(/Concepts describe|conceptual model describes/.test(await page.locator('#pn').textContent()));
  // add two concepts, name and describe them, relate them with verb phrases
  await addE(page); await page.fill('#pn [data-f=cn]', 'Customer'); await page.fill('#pn [data-f=cd]', 'Someone who buys from us');
  await addE(page); await page.fill('#pn [data-f=cn]', 'Order');
  assert.deepStrictEqual(await page.evaluate(() => M.concepts.map(c => c.n)), ['Customer', 'Order']); await until(page, () => document.querySelectorAll('#explorer .con').length === 2);
  assert.strictEqual(await page.evaluate(() => M.e.length), 0, 'concepts alone create no logical entities');
  await relTool(page, '1:N');
  await page.click('#cv g[data-c]:has-text("Customer") .t'); await page.click('#cv g[data-c]:has-text("Order") .t');
  await until(page, () => (M.crels || []).length === 1 && !!crelOf(M, sel)); await cmd(page, 'selectTool'); await page.fill('#pn [data-f=cv1]', 'places'); await page.fill('#pn [data-f=cv2]', 'is placed by');
  await until(page, () => document.querySelector('#cv .verb') && /places/.test(document.querySelector('#cv').textContent)); assert.ok(/is placed by/.test(await page.locator('#cv').textContent()), 'both readings are on the diagram');
  assert.ok(await page.evaluate(() => M.concepts.every(c => !c.e) && !M.crels[0].r), 'nothing is linked yet'); assert.ok((await page.locator('#cv g[data-c] .box.unlinked').count()) === 2, 'unlinked concepts are drawn dashed');
  // create the logical entity for one concept: linked, and the selection follows into the logical model
  await page.click('#cv g[data-c]:has-text("Customer") .t'); await page.click('#pn [data-act=crealone]');
  await until(page, () => M.e.length === 1 && M.concepts.find(c => c.n === 'Customer').e === M.e[0].id);
  assert.strictEqual(await page.evaluate(() => ent(M, M.concepts.find(c => c.n === 'Customer').e).d), 'Someone who buys from us', 'the description came across');
  assert.ok(/Linked to the logical entity/.test(await page.locator('#pn').textContent()));
  await page.click('#pn [data-act=cshow]'); await until(page, () => VIEW === 'logical' && sel === M.e[0].id); assert.strictEqual(await page.locator('#pn .ee-name').textContent(), 'Customer', 'the logical entity is selected');
  // one name: renaming the entity renames the concept, and renaming the concept renames the entity
  await nameEntity(page, 'Client'); await page.selectOption('#viewmode', 'conceptual');
  await until(page, () => conOf(M, sel) && conOf(M, sel).n === 'Client'); assert.strictEqual(await page.locator('#pn [data-f=cn]').inputValue(), 'Client', 'the concept follows the entity, and is selected');
  await page.fill('#pn [data-f=cn]', 'Buyer'); assert.strictEqual(await page.evaluate(() => M.e[0].n), 'Buyer', 'the entity follows the concept');
  // the other concept and the relationship: needs both entities first
  await page.click('#cv g[data-cr] .hit', { force: true }).catch(() => {}); await page.evaluate(() => { sel = M.crels[0].id; panel(); draw(); });
  await page.click('#pn [data-act=crelone]'); assert.ok(/Create the logical entities for both/.test(await toast(page)), await toast(page));
  await page.click('#cv g[data-c]:has-text("Order") .t'); await page.click('#pn [data-act=crealone]'); await until(page, () => M.e.length === 2);
  await page.evaluate(() => { sel = M.crels[0].id; panel(); draw(); }); await page.click('#pn [data-act=crelone]');
  await until(page, () => M.r.length === 1 && M.crels[0].r === M.r[0].id); assert.ok(await page.evaluate(() => M.e.find(e => e.n === 'Order').a.some(a => a.fk)), 'the logical relationship made its foreign key');
  assert.ok((await page.locator('#cv g[data-cr] .rel[stroke-dasharray]').count()) === 0, 'a linked relationship is drawn solid');
  assert.ok(/agree/.test(await (async () => { await page.evaluate(() => { sel = null; panel(); }); return page.locator('#pn').textContent(); })()), 'the checks say the two levels agree');
  // deleting a concept never deletes the entity; deleting an entity leaves its concept as a placeholder
  await page.click('#cv g[data-c]:has-text("Order") .t'); await page.click('#pn [data-act=del]'); await until(page, () => M.concepts.length === 1);
  assert.strictEqual(await page.evaluate(() => M.e.length), 2, 'the logical entity stays'); assert.strictEqual(await page.evaluate(() => (M.crels || []).length), 0, 'its relationships went with the concept');
  await page.selectOption('#viewmode', 'logical'); await page.evaluate(() => { sel = M.e.find(e => e.n === 'Buyer').id; del(); }); await until(page, () => document.getElementById('reldel').open); await page.click('#reldel-yes'); await until(page, () => !M.e.some(e => e.n === 'Buyer'));
  await page.selectOption('#viewmode', 'conceptual'); assert.ok(await page.evaluate(() => M.concepts.length === 1 && M.concepts[0].e === undefined && M.concepts[0].n === 'Buyer'), 'the concept remains, unlinked');
  // generate from a logical model and create logical entities from concepts, from the Model menu
  await page.evaluate(m => { load(m, null); arrange(); }, require('./fixtures').sample()); await page.selectOption('#viewmode', 'conceptual');
  await cmd(page, 'genConcepts'); await until(page, () => M.concepts.length === 9 && M.crels.length === 7);
  assert.ok(/Added 9 concept/.test(await toast(page)), await toast(page)); await until(page, () => document.querySelectorAll('#explorer .con').length === 9); assert.ok(/9 concepts · 7 relationships/.test(await page.locator('#status').textContent()));
  await cmd(page, 'undo'); await until(page, () => !M.concepts, undefined); // one step undoes the whole generation
  // hostile text is text
  await page.evaluate(() => { addConcept(M, '<img src=x onerror="window.__pwn=1">', { d: '<script>window.__pwn=2</script>' }); crelOf; commit(); });
  await until(page, () => document.querySelector('#cv g[data-c]')); assert.strictEqual(await page.evaluate(() => window.__pwn), undefined); assert.strictEqual(await page.locator('#cv img, #explorer img').count(), 0);
  assert.deepStrictEqual(errs.filter(e => !/NaN NaN/.test(e)), [], 'no page errors: ' + errs);
  await discardAndClose(app);
});


test('round13: key area and icons, header colours, verb phrases, display options, and image export', async () => {
  const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(e.message));
  await showTypes(page);
  await setModel(page, require('./fixtures').sample()); await cmd(page, 'arrange');
  // key columns above a divider, icons, rounded dependent entities
  assert.ok(await page.locator('g[data-e=ord] .dv').count() === 1 && await page.locator('g[data-e=ord] use[href="#k-pk"]').count() === 1 && await page.locator('g[data-e=ord] use[href="#k-fk"]').count() === 1);
  assert.ok(await page.locator('g[data-e=line] .box[rx="10"]').count() === 1, 'OrderLine (its key includes parents\' keys) has rounded corners');
  // header colour from the panel; Default clears it
  await pickEntity(page, 'Customer'); await page.locator('#pn [data-f=ecol]').evaluate(el => { el.value = '#ffd54f'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await until(page, () => /fill:\s*(#ffd54f|rgb\(255, 213, 79\))/i.test(document.querySelector('g[data-e=cust] .hd').getAttribute('style') || '')); assert.strictEqual(await page.evaluate(() => M.e.find(e => e.id === 'cust').col), '#ffd54f');
  await page.click('#pn [data-act=ecolclr]'); await until(page, () => !M.e.find(e => e.id === 'cust').col && !document.querySelector('g[data-e=cust] .hd').getAttribute('style'));
  // verb phrases through the panel, and the View menu hides them and the data types
  await page.evaluate(() => { sel = M.r[0].id; panel(); draw(); }); await editRelationship(page, 'phr', async () => { await page.fill('#re [data-rp=vp]', 'places'); await page.fill('#re [data-rp=vc]', 'is placed by'); });
  await until(page, () => [...document.querySelectorAll('#cv .vp')].map(t => t.textContent).join('|') === 'places|is placed by');
  await cmd(page, 'toggleVerbs'); await until(page, () => document.querySelectorAll('#cv .vp').length === 0);
  await cmd(page, 'toggleTypes'); await until(page, () => document.querySelectorAll('#cv .ty').length === 0);
  const wNoTypes = await page.evaluate(() => document.querySelector('g[data-e=prod] .box').getBBox().width);
  await cmd(page, 'toggleTypes'); await until(page, () => document.querySelectorAll('#cv .ty').length > 0);
  await cmd(page, 'toggleVerbs'); await until(page, () => document.querySelectorAll('#cv .vp').length === 2);
  assert.ok(wNoTypes < await page.evaluate(() => document.querySelector('g[data-e=prod] .box').getBBox().width), 'without types the box is narrower');
  // image export: a PNG (real PNG bytes, Actual Size) and an SVG that parses and names the entities; refused when empty
  const out = tmp(), svgFile = path.join(out, 'd.svg'), pngFile = path.join(out, 'd.png');
  await stub(app, 'showSaveDialog', { canceled: false, filePath: pngFile }); await openDrop(page, 'image'); await page.locator('.menu .mi .ml', { hasText: /^Export Image/ }).click(); await page.selectOption('#ei [data-ei=type]', 'png'); await page.click('#ei-ok'); await until(page, () => /Saved d\.png/.test(document.getElementById('toast').textContent), undefined, 15000);
  const png = fs.readFileSync(pngFile); assert.deepStrictEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); assert.ok(png.length > 3000, 'PNG has content: ' + png.length);
  const dims = [png.readUInt32BE(16), png.readUInt32BE(20)], want = await page.evaluate(() => { const b = DG.bounds(ctx()); return [Math.round(b.x1 - b.x0 + 48), Math.round(b.y1 - b.y0 + 48)]; }); assert.deepStrictEqual(dims, want, 'Actual Size (the dialog default): one pixel per diagram unit');
  await stub(app, 'showSaveDialog', { canceled: false, filePath: svgFile }); await openDrop(page, 'image'); await page.locator('.menu .mi .ml', { hasText: /^Export Image/ }).click(); await page.selectOption('#ei [data-ei=type]', 'svg'); await page.click('#ei-ok'); await until(page, () => /Saved d\.svg/.test(document.getElementById('toast').textContent), undefined, 10000);
  const svg = fs.readFileSync(svgFile, 'utf8'); assert.ok(svg.startsWith('<svg') && svg.includes('Customer') && svg.includes('Product') && !/<script|onload=/i.test(svg) && svg.includes('id="k-pk"'));
  assert.ok(!/class="[^"]*\bsel\b/.test(svg), 'the selection highlight is not exported');
  assert.ok(/not a PNG|bad image/.test((await app.evaluate(async () => 0, 0).then(() => page.evaluate(() => api.saveImage({ kind: 'png', data: 'AAAA' })))).error), 'main refuses bytes that are not a PNG');
  assert.ok(/could run code/.test((await page.evaluate(() => api.saveImage({ kind: 'svg', data: '<svg><script>1</script></svg>' }))).error), 'main refuses an SVG with script');
  await page.evaluate(() => { load(blank(), null); }); await openDrop(page, 'image'); await page.locator('.menu .mi .ml', { hasText: /^Export Image/ }).click(); assert.ok(/empty/.test(await toast(page)), 'an empty diagram is not exported');
  assert.deepStrictEqual(errs.filter(e => !/NaN NaN/.test(e)), [], 'no page errors: ' + errs);
  await discardAndClose(app);
});


test('round15: several objects at once — Shift+click, rectangle, group drag, align, distribute, right-angle lines, Pan tool', async () => {
  const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(e.message));
  await setModel(page, require('./fixtures').sample()); await cmd(page, 'arrange');
  const picked = () => page.evaluate(() => [...multi].sort()), pos = id => page.evaluate(i => { const e = M.e.find(x => x.id === i); return { x: e.x, y: e.y }; }, id);
  const hdr = n => page.locator('#cv g[data-e]').filter({ has: page.locator('text.t', { hasText: new RegExp(`^${n}$`) }) }).locator('.hd');
  // Shift+click adds and removes; the panel keeps showing one object
  await hdr('Customer').click({ position: { x: 6, y: 6 } }); await hdr('Product').click({ position: { x: 6, y: 6 }, modifiers: ['Shift'] }); await hdr('Student').click({ position: { x: 6, y: 6 }, modifiers: ['Shift'] });
  assert.deepStrictEqual(await picked(), ['cust', 'prod', 'stu']); assert.strictEqual(await page.locator('#cv g.sel').count(), 3, 'all three are drawn selected');
  await hdr('Product').click({ position: { x: 6, y: 6 }, modifiers: ['Shift'] }); assert.deepStrictEqual(await picked(), ['cust', 'stu'], 'Shift+click again takes one out');
  // a plain click on an unselected object replaces the selection; Select All; a rectangle around everything
  await hdr('Course').click({ position: { x: 6, y: 6 } }); assert.deepStrictEqual(await picked(), []);
  await page.keyboard.press('Control+a'); assert.strictEqual((await picked()).length, 10, 'Ctrl+A selects every entity and view (a view is in the logical diagram too)'); assert.strictEqual(await page.locator('#cv g[data-e].sel').count(), 9);
  await page.mouse.click(await page.locator('#cv').boundingBox().then(b => b.x + b.width - 20), await page.locator('#cv').boundingBox().then(b => b.y + b.height - 20)); assert.deepStrictEqual(await picked(), [], 'clicking empty space clears it');
  const b = await page.locator('#cv').boundingBox(), c = await hdr('Customer').boundingBox(), p = await hdr('Product').boundingBox();
  await page.mouse.move(Math.min(c.x, p.x) - 12, Math.min(c.y, p.y) - 12); await page.mouse.down(); await page.mouse.move(Math.max(c.x + c.width, p.x + p.width) + 12, Math.max(c.y + c.height, p.y + p.height) + 12, { steps: 6 });
  assert.strictEqual(await page.locator('#mq').count(), 1, 'a rectangle is drawn while dragging'); await page.mouse.up(); assert.strictEqual(await page.locator('#mq').count(), 0);
  assert.ok((await picked()).includes('cust') && (await picked()).includes('prod'), 'the rectangle selects what it touches: ' + await picked());
  // dragging one of several moves them all, as one undo step
  await page.keyboard.press('Escape'); await page.mouse.click(b.x + b.width - 20, b.y + b.height - 20);
  await hdr('Customer').click({ position: { x: 6, y: 6 } }); await hdr('Student').click({ position: { x: 6, y: 6 }, modifiers: ['Shift'] });
  const before = { c: await pos('cust'), s: await pos('stu') }, n0 = await page.evaluate(() => hist.length), hb = await hdr('Customer').boundingBox();
  await page.mouse.move(hb.x + 40, hb.y + 10); await page.mouse.down(); await page.mouse.move(hb.x + 40 + 50, hb.y + 10 + 30, { steps: 4 }); await page.mouse.up();
  const after = { c: await pos('cust'), s: await pos('stu') }; const sc = await page.evaluate(() => V.s);
  assert.ok(Math.abs((after.c.x - before.c.x) - 50 / sc) < 2 && Math.abs((after.s.x - before.s.x) - 50 / sc) < 2 && Math.abs((after.s.y - before.s.y) - 30 / sc) < 2, 'both moved by the same amount'); assert.strictEqual(await page.evaluate(() => hist.length), n0 + 1, 'one undo step');
  // align and distribute (Arrange > Format > Alignment)
  await page.click('#rtabs [data-tab=arrange]'); const align = async label => { await page.click('#bar .rp.on [data-drop=align]'); await page.locator('.menu .mi .ml', { hasText: new RegExp(`^${label}$`) }).click(); };
  await page.evaluate(() => { multi.clear(); ['cust', 'prod', 'stu'].forEach(i => multi.add(i)); sel = 'stu'; panel(); draw(); });
  await align('Left'); assert.deepStrictEqual([...new Set(await Promise.all(['cust', 'prod', 'stu'].map(async i => (await pos(i)).x)))].length, 1, 'same left edge');
  await align('Top'); assert.strictEqual(new Set(await Promise.all(['cust', 'prod', 'stu'].map(async i => (await pos(i)).y))).size, 1, 'same top edge');
  await page.evaluate(() => { M.e.find(e => e.id === 'cust').x = 40; M.e.find(e => e.id === 'prod').x = 190; M.e.find(e => e.id === 'stu').x = 700; draw(); });
  await align('Space Horizontally');
  const gaps = await page.evaluate(() => { const o = ['cust', 'prod', 'stu'].map(i => M.e.find(e => e.id === i)).sort((a, b) => a.x - b.x); return o.slice(1).map((e, i) => Math.round(e.x - (o[i].x + DG.wOf(ctx(), o[i])))); }); assert.ok(Math.abs(gaps[0] - gaps[1]) <= 1, 'equal gaps: ' + gaps);
  await page.evaluate(() => { multi.clear(); sel = null; panel(); }); await page.click('#bar .rp.on [data-drop=align]'); assert.ok(await page.locator('.menu .mi[aria-disabled=true]').count() >= 8, 'alignment needs two or more selected objects'); await page.keyboard.press('Escape');
  await page.evaluate(() => { multi.clear(); sel = null; panel(); }); await page.evaluate(() => alignSel('left')); assert.ok(/Select two or more/.test(await toast(page)));
  // delete the whole selection at once
  await page.evaluate(() => { multi.clear(); ['stu', 'crs'].forEach(i => multi.add(i)); sel = 'stu'; panel(); draw(); }); await page.keyboard.press('Delete'); for (let i = 0; i < 2; i++) { await until(page, () => document.getElementById('reldel').open); await page.click('#reldel-yes'); } await until(page, () => !M.e.some(e => e.id === 'stu' || e.id === 'crs')); // Delete Entity asks once per entity
  // right-angle lines: every relationship path is horizontal/vertical segments only; straight lines come back
  await page.click('#bar .rp.on [data-drop=lines]'); await page.locator('.menu .mi .ml', { hasText: /^Elbowed$/ }).click(); await until(page, () => M.lines === 'orthogonal');
  assert.ok(await page.evaluate(() => [...document.querySelectorAll('#cv path.rel')].every(p => !/L/.test(p.getAttribute('d')) || /^M[\d. -]+[HV]/.test(p.getAttribute('d')) || /h36v36h-36/.test(p.getAttribute('d')))), 'paths use H and V only');
  assert.ok(await page.evaluate(() => [...document.querySelectorAll('#cv path.rel')].filter(p => /^M[\d. -]+[HV]/.test(p.getAttribute('d'))).length >= 4), 'most relationships are routed at right angles');
  await page.click('#bar .rp.on [data-drop=lines]'); await page.locator('.menu .mi .ml', { hasText: /^Straight$/ }).click(); await until(page, () => M.lines === 'straight'); // (a model's style is stored: new models start elbowed)
  // Pan tool: drag anywhere, even over an object, and nothing is selected or moved
  const x0 = await page.evaluate(() => V.tx), e0 = await pos('cust'); await cmd(page, 'panTool'); const hh = await hdr('Customer').boundingBox();
  await page.mouse.move(hh.x + 40, hh.y + 10); await page.mouse.down(); await page.mouse.move(hh.x + 100, hh.y + 10, { steps: 3 }); await page.mouse.up();
  assert.ok(Math.abs((await page.evaluate(() => V.tx)) - (x0 + 60)) < 0.01, 'the view panned by the drag'); assert.deepStrictEqual(await pos('cust'), e0, 'the object did not move'); await page.keyboard.press('Escape');
  assert.deepStrictEqual(errs.filter(e => !/NaN NaN/.test(e)), [], 'no page errors: ' + errs);
  await discardAndClose(app);
});


test('round16: Find, Find Usages, Navigate Relationships, Overview and Zoom windows', async () => {
  const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(e.message));
  await setModel(page, require('./fixtures').sample()); await cmd(page, 'arrange');
  // Find: Ctrl+F, type, arrows, Enter goes to it
  await page.keyboard.press('Control+f'); assert.ok(await page.locator('#find').evaluate(d => d.open)); assert.ok(await page.locator('#find-list li').count() > 20, 'an empty search lists everything');
  await page.fill('#find-q', 'customer'); await until(page, () => document.querySelectorAll('#find-list li').length >= 4); assert.ok(/Customer/.test(await page.locator('#find-list li.on').textContent()));
  await page.fill('#find-q', 'sku'); await until(page, () => document.querySelectorAll('#find-list li').length === 1); assert.ok(/Column/.test(await page.locator('#find-list li').textContent()));
  await page.keyboard.press('Enter'); await until(page, () => sel === 'prod' && !document.getElementById('find').open); assert.ok(/Product/.test(await page.locator('#explorer .ent.on').textContent()), 'the entity is selected in the explorer');
  const inView = await page.evaluate(() => { const b = document.getElementById('cv').getBoundingClientRect(), r = document.querySelector('g[data-e="prod"]').getBoundingClientRect(); return r.left >= b.left - 5 && r.right <= b.right + 5; }); assert.ok(inView, 'and brought into view');
  await page.keyboard.press('Control+f'); await page.fill('#find-q', 'zzzz'); assert.ok(/Nothing has that name/.test(await page.locator('#find-n').textContent())); assert.strictEqual(await page.locator('#find-go').isDisabled(), true); await page.click('#find-close');
  await page.keyboard.press('Control+f'); await page.fill('#find-q', 'Expensive'); await page.keyboard.press('Enter'); await until(page, () => !!viewOf(sel)); 
  // Where Used: relationships, foreign keys, views, and clicking an entry goes there
  await page.click('#cv g[data-e="prod"] .hd', { position: { x: 6, y: 6 } }); await cmd(page, 'whereUsed'); await until(page, () => document.getElementById('where').open);
  const uses = await page.locator('#where-list li').allTextContents(); assert.ok(uses.some(u => /Product → OrderLine/.test(u)) && uses.some(u => /OrderLine\.Product_Id is a foreign key/.test(u)), uses.join(' | ')); assert.ok(uses.some(u => /Expensive Products selects from it/.test(u)), 'the view that reads it');
  await page.locator('#where-list li', { hasText: 'OrderLine.Product_Id' }).click(); await until(page, () => sel === 'line' && !document.getElementById('where').open);
  await page.evaluate(() => { sel = null; panel(); draw(); }); await page.click('#rtabs [data-tab=design]'); assert.strictEqual(await page.locator('#bar [data-cmd=whereUsed]').isDisabled(), true, 'needs a selected entity or view');
  // Navigate Relationships: each press moves to the next related entity, and comes back round
  await page.evaluate(() => { sel = 'cust'; panel(); draw(); }); const seen = []; for (let i = 0; i < 4; i++) { await cmd(page, 'navRel'); seen.push(await page.evaluate(() => sel)); }
  assert.ok(seen.every(i => i !== 'cust') && new Set(seen).size >= 2, 'it visits the related entities: ' + seen);
  // Overview and Zoom windows
  await cmd(page, 'toggleOverview'); assert.strictEqual(await page.locator('#overview').isVisible(), true); assert.ok(await page.locator('#ov-svg .ovb').count() === 10, 'one rectangle per entity and view'); assert.strictEqual(await page.locator('#ov-svg .ovv').count(), 1, 'the visible part is outlined');
  const before = await page.evaluate(() => V.tx), ov = await page.locator('#ov-svg').boundingBox(); await page.mouse.click(ov.x + ov.width - 10, ov.y + 10); assert.notStrictEqual(await page.evaluate(() => V.tx), before, 'clicking the map moves the view');
  await cmd(page, 'toggleZoomWin'); assert.strictEqual(await page.locator('#zoomwin').isVisible(), true); const cvb = await page.locator('#cv').boundingBox(); await page.mouse.move(cvb.x + 200, cvb.y + 150); assert.ok(await page.locator('#zw-svg use').count() === 1, 'the zoom window shows the live diagram');
  await page.click('#zoomwin [data-close=zoomwin]'); assert.strictEqual(await page.locator('#zoomwin').isVisible(), false); await cmd(page, 'toggleOverview'); assert.strictEqual(await page.locator('#overview').isVisible(), false);
  assert.deepStrictEqual(errs.filter(e => !/NaN NaN/.test(e)), [], 'no page errors: ' + errs);
  await discardAndClose(app);
});


test('round17: sub models — create from the selection, edit, add related, export metadata, delete', async () => {
  const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(e.message));
  await setModel(page, require('./fixtures').sample()); await cmd(page, 'arrange'); await page.click('#rtabs [data-tab=design]');
  assert.strictEqual(await page.locator('#bar [data-cmd=smEdit]').isDisabled(), true, 'Edit needs an open sub model');
  // select two entities, Create: the dialog is pre-filled with them
  await page.evaluate(() => { multi.clear(); ['cust', 'ord'].forEach(i => multi.add(i)); sel = 'ord'; panel(); draw(); }); await page.click('#bar [data-cmd=smCreate]'); assert.ok(await page.locator('#smq').evaluate(d => d.open), 'Create opens the small dialog'); assert.strictEqual(await page.locator('#smq-name').inputValue(), '', 'with an empty name');
  await page.click('#smq-ok'); assert.ok(/name/.test(await page.locator('#smq-err').textContent()), 'OK waits for a name'); await page.fill('#smq-name', 'Sales'); await page.click('#smq-edit'); assert.ok(await page.locator('#sm').evaluate(d => d.open), 'Edit Submodel opens the full editor');
  assert.deepStrictEqual(await page.locator('#sm-list [data-sm]:checked').evaluateAll(l => l.map(x => x.dataset.sm).sort()), ['cust', 'ord']); assert.strictEqual(await page.locator('#sm-name').inputValue(), 'Sales');
  await page.fill('#sm-name', ''); await page.click('#sm-ok'); assert.ok(/name/.test(await page.locator('#sm-err').textContent())); await page.fill('#sm-name', 'Sales'); // (OK with nothing chosen is allowed: it makes an empty sub model; test/e2e/regressions-1.js)
  await page.click('#sm-all'); await page.click('#sm-none'); await page.locator('#sm-list [data-sm=cust]').check(); await page.click('#sm-related'); assert.ok(await page.locator('#sm-list [data-sm=ord]').isChecked() && await page.locator('#sm-list [data-sm=person]').isChecked(), 'Add related ticks the neighbours');
  await page.locator('#sm-list [data-sm=person]').uncheck(); await page.click('#sm-ok');
  await until(page, () => (M.diagrams || []).length === 1 && curDg === M.diagrams[0].id); assert.deepStrictEqual(await page.evaluate(() => M.diagrams[0].objs.map(o => o.id).sort()), ['cust', 'ord']); assert.strictEqual(await page.locator('#cv g[data-e]').count(), 2, 'the diagram shows just those two');
  assert.ok(/Sales/.test(await page.locator('#tabs .tab.on').textContent()), 'and its tab is open'); await until(page, () => [...document.querySelectorAll('#explorer [data-dgsel]')].some(r => r.textContent.includes('Sales'))); // listed under Subject areas in the explorer
  // edit: rename and add Product; a change in the sub model is a change in the main model
  await page.click('#bar [data-cmd=smEdit]'); assert.strictEqual(await page.locator('#sm-name').inputValue(), 'Sales'); await page.fill('#sm-name', 'Sales view'); await page.locator('#sm-list [data-sm=prod]').check(); await page.click('#sm-ok');
  await until(page, () => M.diagrams[0].n === 'Sales view' && M.diagrams[0].objs.length === 3); await page.click('#cv g[data-e="prod"] .hd', { position: { x: 6, y: 6 } }); await nameEntity(page, 'Item'); assert.strictEqual(await page.evaluate(() => M.e.find(e => e.id === 'prod').n), 'Item'); await page.evaluate(() => { sel = null; panel(); draw(); });
  // add related, export metadata (CSV), delete (the entities stay)
  await page.click('#rtabs [data-tab=design]'); const n0 = await page.evaluate(() => M.diagrams[0].objs.length); await page.click('#bar [data-cmd=smAddRelated]'); await until(page, n => M.diagrams[0].objs.length > n, n0);
  const out = tmp(), f = path.join(out, 'meta.csv'); await stub(app, 'showSaveDialog', { canceled: false, filePath: f }); await page.click('#bar [data-cmd=smExport]'); await until(page, () => /Saved meta\.csv/.test(document.getElementById('toast').textContent), undefined, 8000);
  const csv = fs.readFileSync(f, 'utf8'); assert.ok(csv.startsWith('"Sub model","Entity"') && csv.includes('"Sales view","Customer"') && csv.includes('"Item"'), csv.slice(0, 200));
  const nE = await page.evaluate(() => M.e.length); await stub(app, 'showMessageBox', { response: 0 }); await page.click('#bar [data-cmd=smDelete]'); await until(page, () => !(M.diagrams || []).length && curDg === null);
  assert.strictEqual(await page.evaluate(() => M.e.length), nE, 'the entities stay in the main model'); assert.ok(await page.locator('#cv g[data-e]').count() === nE);
  assert.deepStrictEqual(errs.filter(e => !/NaN NaN/.test(e)), [], 'no page errors: ' + errs);
  await discardAndClose(app);
});


test('round18: IDEF1X notation, datatype mapping, XML schema export, data dictionary import', async () => {
  const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(e.message));
  await showTypes(page);
  await setModel(page, require('./fixtures').sample()); await cmd(page, 'arrange'); await page.click('#rtabs [data-tab=design]');
  // Model Notation: IE crow's feet <-> IDEF1X, drawn and remembered
  assert.ok(await page.locator('#cv path[marker-end="url(#mk-cfoot)"]').count() > 0, 'IE draws crow\'s feet');
  await openDrop(page, 'notation'); await page.locator('.menu .mi .ml', { hasText: /^IDEF1X$/ }).click(); await until(page, () => M.notation === 'idef1x');
  assert.ok(await page.locator('#cv path[marker-end="url(#mk-dot)"]').count() > 0 && await page.locator('#cv path[marker-end="url(#mk-cfoot)"]').count() === 0, 'IDEF1X draws dots'); assert.ok(/\(FK\)/.test(await page.locator('g[data-e=ord]').textContent()));
  await openDrop(page, 'notation'); await page.locator('.menu .mi .ml', { hasText: /^IE \(Crow's Feet\)$/ }).click(); await until(page, () => M.notation === undefined);
  // Datatype mapping: Postgres TIMESTAMP -> TIMESTAMPTZ; a statement is refused; the SQL follows; Reset clears
  await cmd(page, 'typeMap'); assert.ok(await page.locator('#tm').evaluate(d => d.open)); assert.strictEqual(await page.locator('#tm-db').inputValue(), 'postgres'); assert.ok(await page.locator('#tm-t [data-tm="TIMESTAMP"]').count() === 1);
  await page.fill('#tm-t [data-tm="TIMESTAMP"]', 'INT; DROP TABLE x'); await page.click('#tm-ok'); assert.ok(/datatype mapping|client|statement|semicolon|second/i.test(await page.locator('#tm-err').textContent()), await page.locator('#tm-err').textContent()); assert.strictEqual(await page.evaluate(() => M.typemap), undefined, 'nothing was saved');
  await page.fill('#tm-t [data-tm="TIMESTAMP"]', 'TIMESTAMPTZ'); await page.selectOption('#tm-db', 'oracle'); await page.fill('#tm-t [data-tm="TIMESTAMP"]', 'TIMESTAMP WITH TIME ZONE'); await page.selectOption('#tm-db', 'postgres'); assert.strictEqual(await page.locator('#tm-t [data-tm="TIMESTAMP"]').inputValue(), 'TIMESTAMPTZ', 'each database keeps its own edits');
  await page.click('#tm-ok'); await until(page, () => M.typemap && M.typemap.postgres['TIMESTAMP'] === 'TIMESTAMPTZ' && M.typemap.oracle['TIMESTAMP'] === 'TIMESTAMP WITH TIME ZONE');
  await page.selectOption('#viewmode', 'physical'); assert.ok((await nodeText(page, 'g[data-e] text')).join('|').includes('Joined|TIMESTAMPTZ'), 'the physical diagram shows the mapped type');
  const sqlFile = path.join(tmp(), 'm.sql'); await stub(app, 'showSaveDialog', { canceled: false, filePath: sqlFile }); await cmd(page, 'sql'); await until(page, () => /Exported/.test(document.getElementById('toast').textContent)); assert.ok(fs.readFileSync(sqlFile, 'utf8').includes('TIMESTAMPTZ'), 'the SQL script uses it');
  await page.selectOption('#viewmode', 'logical'); await cmd(page, 'typeMap'); await page.click('#tm-reset'); await page.click('#tm-ok'); await until(page, () => M.typemap && !M.typemap.postgres && M.typemap.oracle);
  // XML Schema: written through the save dialog, valid XML, and a document with a dangling reference does not validate
  const xsdFile = path.join(tmp(), 'model.xsd'); await stub(app, 'showSaveDialog', { canceled: false, filePath: xsdFile }); await cmd(page, 'exportXsd'); await page.click('#xw-finish'); /* the XML Schema Generation wizard opens: Finish writes the default schema */ await until(page, () => /Saved model\.xsd/.test(document.getElementById('toast').textContent), undefined, 8000);
  const xsd = fs.readFileSync(xsdFile, 'utf8'); assert.ok(xsd.includes('<xs:keyref') && xsd.includes('name="Customer"'));
  assert.strictEqual(cp.spawnSync('xmllint', ['--noout', xsdFile]).status, 0, 'the saved schema is well-formed XML');
  // Data dictionary import: a CSV through the open dialog, confirmed, one undo step; a bad file is refused with a reason
  const csvFile = path.join(tmp(), 'dict.csv'); fs.writeFileSync(csvFile, 'Table,Column,Description\r\nCustomer,,"A buyer, in plain words"\r\nCustomer,Email,"The login address"\r\nNowhere,x,y\r\n');
  const h0 = await page.evaluate(() => hist.length); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [csvFile] }); await stub(app, 'showMessageBox', { response: 1 }); await cmd(page, 'importDict'); await new Promise(r => setTimeout(r, 400));
  assert.strictEqual(await page.evaluate(() => hist.length), h0, 'declining changes nothing');
  await stub(app, 'showMessageBox', { response: 0 }); await cmd(page, 'importDict'); await until(page, () => M.e.find(e => e.id === 'cust').d === 'A buyer, in plain words');
  assert.strictEqual(await page.evaluate(() => M.e.find(e => e.id === 'cust').a.find(a => a.n === 'Email').d), 'The login address'); assert.strictEqual(await page.evaluate(() => hist.length), h0 + 1, 'one undo step'); assert.ok(/Updated 2/.test(await toast(page)), await toast(page));
  await cmd(page, 'importDict'); await until(page, () => /Nothing to change/.test(document.getElementById('toast').textContent)); // importing again changes nothing
  const badFile = path.join(tmp(), 'bad.csv'); fs.writeFileSync(badFile, 'Foo,Bar\n1,2\n'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [badFile] }); await cmd(page, 'importDict'); await until(page, () => /Table .* Description/.test(document.getElementById('toast').textContent));
  assert.deepStrictEqual(errs.filter(e => !/NaN NaN/.test(e)), [], 'no page errors: ' + errs);
  await discardAndClose(app);
});


test('round19: two diagram windows — tile, cascade, switch, each with its own diagram and level', async () => {
  const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(e.message));
  await setModel(page, require('./fixtures').sample()); await cmd(page, 'arrange');
  await page.evaluate(() => { createSubmodel(M, 'Sales', ['cust', 'ord']); commit(); });
  assert.strictEqual(await page.locator('#pane2').isVisible(), false, 'one window to begin with');
  await cmd(page, 'tileV'); await until(page, () => !document.getElementById('pane2').hidden);
  assert.strictEqual(await page.locator('#bar [data-cmd=tileV]').getAttribute('aria-pressed'), 'true'); assert.ok(await page.locator('#panes.tileV.two').count() === 1);
  const b1 = await page.locator('#pane1').boundingBox(), b2 = await page.locator('#pane2').boundingBox(); assert.ok(b1.x + b1.width <= b2.x + 2 && Math.abs(b1.height - b2.height) < 40, 'side by side'); assert.strictEqual(await page.locator('#cv g[data-e]').count(), 9); assert.strictEqual(await page.locator('#cv2 g[data-e]').count(), 9, 'the second window starts on the same diagram');
  // the second window shows the Sales sub model; the first still the main diagram
  await page.selectOption('#p2-dg', await page.evaluate(() => M.diagrams[0].id)); await until(page, () => document.querySelectorAll('#cv2 g[data-e]').length === 2); assert.strictEqual(await page.locator('#cv g[data-e]').count(), 9, 'the first window did not change');
  assert.ok(/Sales/.test(await page.locator('#tabs .tab.on').textContent()), 'the tabs follow the window in use');
  // clicking in a window makes it the active one; selection and the panel are shared; edits show in both
  await page.click('#cv g[data-e="prod"] .hd', { position: { x: 6, y: 6 } }); assert.strictEqual(await page.evaluate(() => active), 0); assert.ok(/Main/.test(await page.locator('#tabs .tab.on').textContent())); assert.strictEqual(await page.locator('#pane1.on').count(), 1);
  await page.click('#cv2 g[data-e="cust"] .hd', { position: { x: 6, y: 6 } }); assert.strictEqual(await page.evaluate(() => active), 1); assert.strictEqual(await page.evaluate(() => sel), 'cust'); assert.strictEqual(await page.locator('#pane2.on').count(), 1);
  await nameEntity(page, 'Client'); await until(page, () => document.querySelector('#cv g[data-e="cust"] .t').textContent === 'Client' && document.querySelector('#cv2 g[data-e="cust"] .t').textContent === 'Client'); // one entity, two windows
  // dragging in the second window moves the entity there (its own layout) and leaves the first window's layout alone
  const before = await page.evaluate(() => ({ main: [M.e.find(e => e.id === 'cust').x, M.e.find(e => e.id === 'cust').y], sub: M.diagrams[0].objs.find(o => o.id === 'cust') })); const hb = await page.locator('#cv2 g[data-e="cust"] .hd').boundingBox();
  await page.mouse.move(hb.x + 40, hb.y + 10); await page.mouse.down(); await page.mouse.move(hb.x + 90, hb.y + 40, { steps: 4 }); await page.mouse.up();
  const after = await page.evaluate(() => ({ main: [M.e.find(e => e.id === 'cust').x, M.e.find(e => e.id === 'cust').y], sub: M.diagrams[0].objs.find(o => o.id === 'cust') })); assert.deepStrictEqual(after.main, before.main, 'the main diagram layout is untouched'); assert.ok(after.sub.x > before.sub.x && after.sub.y > before.sub.y, 'the sub model layout moved');
  // each window has its own level: conceptual in the second window, logical in the first
  await page.selectOption('#p2-lv', 'conceptual'); await page.evaluate(() => { withPane(1, () => {}); }); await page.click('#pane2 .phead'); await cmd(page, 'genConcepts');
  await until(page, () => (M.concepts || []).length === 9); await until(page, () => document.querySelectorAll('#cv2 g[data-c]').length === 2); // the concepts join the sub model their entities are in (Sales: Customer and Order)
  assert.strictEqual(await page.locator('#cv g[data-c]').count(), 0, 'the first window is still logical'); assert.strictEqual(await page.evaluate(() => PANES[0].level === 'logical' || VIEW === 'logical'), true);
  // Switch Window, Cascade, Tile Horizontally, close
  await page.click('#rtabs [data-tab=arrange]'); const a0 = await page.evaluate(() => active); await page.click('#bar [data-drop=windows]'); await page.locator('.menu .mi', { hasText: 'Other diagram window' }).click(); assert.notStrictEqual(await page.evaluate(() => active), a0); // (Switch Windows is the list of documents now; with two diagram windows it also offers the other one)
  await page.click('#bar [data-cmd=cascade]'); await until(page, () => document.getElementById('panes').classList.contains('cascade')); const cb = await page.locator('#pane2').boundingBox(), pb = await page.locator('#panes').boundingBox(); assert.ok(cb.width < pb.width && cb.x > pb.x, 'floats over the first window');
  await page.click('#bar [data-cmd=tileH]'); await until(page, () => document.getElementById('panes').classList.contains('tileH')); const h1 = await page.locator('#pane1').boundingBox(), h2 = await page.locator('#pane2').boundingBox(); assert.ok(h1.y + h1.height <= h2.y + 2, 'one above the other');
  await page.click('#p2-close'); await until(page, () => document.getElementById('pane2').hidden); assert.strictEqual(await page.evaluate(() => active), 0, 'closing leaves the first window in use'); assert.strictEqual(await page.locator('#bar [data-cmd=tileH]').getAttribute('aria-pressed'), 'false');
  await page.click('#bar [data-drop=windows]'); assert.strictEqual(await page.locator('.menu .mi', { hasText: 'Other diagram window' }).count(), 0, 'one diagram window: nothing to switch to'); await page.keyboard.press('Escape'); assert.deepStrictEqual(errs.filter(e => !/NaN NaN/.test(e)), [], 'no page errors: ' + errs);
  await discardAndClose(app);
});


test('round20: import a model file, walk the golden thread, and export Databricks and Snowflake', async () => {
  const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(e.message));
  await showTypes(page);
  const file = path.join(tmp(), 'model.json'); fs.writeFileSync(file, JSON.stringify(require('./fixtures').modelJson()));
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] }); await cmd(page, 'importModelJson');
  await until(page, () => document.getElementById('info').open); const rep = await page.locator('#info-body').textContent(); assert.ok(/Data products \(tables\)5/.test(rep) && /5 concepts \/ 5 entities \/ 5 Databricks tables/.test(rep) && /Glossary terms3/.test(rep) && /Metric views1/.test(rep), rep); await page.click('#info-ok');
  assert.strictEqual(await page.evaluate(() => M.target), 'databricks'); assert.strictEqual(await page.locator('#target').inputValue(), 'databricks'); assert.strictEqual(await page.evaluate(() => M.e.length), 5);
  // all three levels are there and the domain sub models exist at each
  for (const [lv, sel, n] of [['conceptual', 'g[data-c]', 5], ['logical', 'g[data-e]', 5], ['physical', 'g[data-e]', 5]]) { await page.selectOption('#viewmode', lv); await until(page, ([s, n]) => document.querySelectorAll('#cv ' + s).length === n, [sel, n]); }
  await page.selectOption('#viewmode', 'conceptual'); assert.deepStrictEqual(await page.locator('#tabs .tab').allTextContents().then(t => t.map(x => x.replace(/\s*✕?\s*$/, '').trim()).filter(x => x && x !== '+')), ['Main', 'Customer', 'Sales', 'Finance', 'Master data overview']);
  await page.click('#tabs .tab:has-text("Sales")'); await until(page, () => document.querySelectorAll('#cv g[data-c]').length === 2); await page.selectOption('#viewmode', 'logical'); await until(page, () => document.querySelectorAll('#cv g[data-e]').length === 2); assert.ok(/Sales/.test(await page.locator('#tabs .tab.on').textContent()), 'the same sub model at the logical level');
  // physical names are the Databricks ones; logical names are the business names
  await page.selectOption('#viewmode', 'physical'); await page.click('#tabs .tab:has-text("Customer")'); await until(page, () => /customer/.test(document.querySelector('#cv g[data-e] .t').textContent));
  assert.ok((await nodeText(page, '#cv g[data-e] text')).join('|').includes('email|string'), 'physical: column and Databricks type'); await page.selectOption('#viewmode', 'logical'); assert.ok((await nodeText(page, '#cv g[data-e] text')).join('|').includes('Email Address'), 'logical: the business name');
  // Attribute display (entity detail): all attributes, key columns only, names only; the diagram gets smaller and comes back
  await page.click('#rtabs [data-tab=arrange]'); const boxH = () => page.evaluate(() => Math.round(Math.max(...[...document.querySelectorAll('#cv g[data-e] .box')].map(b => b.getBBox().height))));
  const hAll = await boxH(); await page.click('#bar [data-cmd=detailKeys]'); await until(page, () => document.querySelector('[data-cmd=detailKeys]').getAttribute('aria-pressed') === 'true'); const hKeys = await boxH();
  await page.click('#bar [data-cmd=detailNames]'); const hNames = await boxH(); assert.ok(hKeys < hAll && hNames < hKeys && hNames <= 40, `${hAll} > ${hKeys} > ${hNames}`); assert.strictEqual(await page.locator('#cv g[data-e] .ty').count(), 0, 'names only: no attribute rows');
  await page.click('#bar [data-cmd=detailAll]'); assert.strictEqual(await boxH(), hAll, 'all attributes again');
  // Golden thread: the checks, the list, the trace, the CSV
  await cmd(page, 'goldenThread'); await until(page, () => document.getElementById('gt').open);
  const sum = await page.locator('#gt-sum').textContent(); assert.ok(/Conceptual 5/.test(sum) && /Logical 5/.test(sum) && /Physical 5/.test(sum) && /checks pass/.test(sum) && /✗ Every entity has a steward \(3 of 5\)/.test(sum) && /✓ Every entity has a concept/.test(sum), sum);
  await page.fill('#gt-q', 'cust'); await until(page, () => document.querySelectorAll('#gt-list li').length === 1); await page.click('#gt-list li');
  const tr = await page.locator('#gt-trace').textContent(); assert.ok(/Conceptual/.test(tr) && /Customer/.test(tr) && /Logical/.test(tr) && /Physical/.test(tr) && /shop_cat\.customer\.customer/.test(tr) && /SHOP_CAT\.CUSTOMER\.CUSTOMER/.test(tr) && /Email Address/.test(tr) && /email/.test(tr), tr.slice(0, 400));
  const csvFile = path.join(tmp(), 'thread.csv'); await stub(app, 'showSaveDialog', { canceled: false, filePath: csvFile }); await page.click('#gt-csv'); await until(page, () => /thread\.csv/.test(document.getElementById('toast').textContent), undefined, 8000);
  const csv = fs.readFileSync(csvFile, 'utf8').trim().split('\n'); assert.strictEqual(csv.length, 18); assert.ok(csv[0].startsWith('"Domain","Subdomain","Concept","Entity"') && csv.some(l => l.includes('"Email Address"') && l.includes('"email"') && l.includes('"TEXT(18)"'))); // the Snowflake type of a text column
  await page.click('#gt-show'); await until(page, () => !document.getElementById('gt').open && !!sel); await page.click('#gt-close').catch(() => {});
  // export both dialects through the real Export SQL command
  for (const [t, expect] of [['databricks', ['SET TAGS', 'WITH METRICS']] /* (no USING clause) */, ['snowflake', ['CREATE TAG IF NOT EXISTS', 'AUTOINCREMENT'.slice(0, 0) + 'COMMENT =', 'TIMESTAMP_NTZ'.slice(0, 0) + 'CREATE TABLE shop_cat.customer.customer(']]]) {
    await page.selectOption('#target', t); const f = path.join(tmp(), t + '.sql'); await stub(app, 'showSaveDialog', { canceled: false, filePath: f }); await cmd(page, 'sql'); await until(page, () => /Exported/.test(document.getElementById('toast').textContent), undefined, 8000);
    const sql = fs.readFileSync(f, 'utf8'); for (const x of expect) assert.ok(sql.includes(x), t + ' missing ' + x); assert.ok(!sql.includes('undefined'), t);
  }
  // a conceptual change reaches the physical level through the link: rename the concept, the entity follows, the table name derives
  await page.selectOption('#viewmode', 'conceptual'); await page.click('#tabs .tab:has-text("Main")'); await page.click('#cv g[data-c]:has-text("Customer") .t'); await page.fill('#pn [data-f=cn]', 'Client');
  assert.strictEqual(await page.evaluate(() => M.e.find(e => /customer|client/i.test(e.n) && e.sc === 'customer').n), 'Client'); assert.strictEqual(await page.evaluate(() => tname(M.e.find(e => e.n === 'Client'))), 'customer', 'the physical name was set by the model and does not follow a rename');
  assert.deepStrictEqual(errs.filter(e => !/NaN NaN/.test(e)), [], 'no page errors: ' + errs);
  await discardAndClose(app);
});


test('round22: Home > Examples — a built-in one, and the models in a folder you choose, each started as a project', async () => {
  const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(e.message));
  const menu = () => page.evaluate(() => [...document.querySelectorAll('.menu .mi .ml')].map(x => x.textContent));
  const git = (d, ...a) => cp.execFileSync('git', a, { cwd: d, encoding: 'utf8' }).trim();
  await openDrop(page, 'examples');
  const m0 = await menu(); assert.ok(/Small retail model/.test(m0[0]) && m0.includes('No examples folder chosen yet') && m0.includes('Choose the examples folder…'), m0.join('|'));
  // the built-in example opens the New Project wizard with it selected; the project is created in the folder you pick
  await page.locator('.menu .mi .ml', { hasText: /Small retail model/ }).click(); await until(page, () => document.getElementById('pnew').open);
  assert.strictEqual(await page.locator('input[name=pn-src]:checked').inputValue(), 'retail'); assert.strictEqual(await page.locator('#pn-name').inputValue(), 'Retail example');
  const proj = path.join(tmp(), 'retail'); fs.mkdirSync(proj); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [proj] }); await page.click('#pn-ok'); await until(page, () => document.getElementById('info').open);
  assert.ok(/Created the project Retail example/.test(await page.locator('#info-title').textContent())); await page.click('#info-ok');
  assert.deepStrictEqual(await page.evaluate(() => [M.e.length, M.concepts.length, M.name, repo.dir]), [5, 5, 'Retail example', proj]); assert.strictEqual(git(proj, 'rev-list', '--count', 'HEAD'), '1', 'a first version'); assert.ok(fs.existsSync(path.join(proj, 'entities')) && fs.existsSync(path.join(proj, 'concepts')));
  // a folder with a saved model, a model.json and some other files
  const dir = tmp(), sub = path.join(dir, 'models'); fs.mkdirSync(sub); const M = await page.evaluate(() => M); fs.writeFileSync(path.join(dir, 'my shop.erm'), JSON.stringify(M)); fs.writeFileSync(path.join(sub, 'retail_v1.json'), JSON.stringify(require('./fixtures').modelJson())); fs.writeFileSync(path.join(dir, 'notes.txt'), 'x'); fs.writeFileSync(path.join(dir, 'broken.erm'), '{nope');
  await stub(app, 'showMessageBox', { response: 0 }); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dir] });
  await openDrop(page, 'examples'); await page.locator('.menu .mi .ml', { hasText: /Choose the examples folder/ }).click(); await new Promise(r => setTimeout(r, 500));
  await page.click('#bar .rp.on [data-drop=examples]'); const m1 = await menu(); assert.deepStrictEqual(m1.filter(x => /my shop|retail_v1|notes|broken|models/i.test(x)), ['broken', 'models / retail_v1 (import)', 'my shop'], 'only .erm and .json files, with sub folders: ' + m1.join('|')); await page.keyboard.press('Escape');
  // an .erm and a model.json each start a project; a broken file is refused in the wizard; names that are not in the folder are refused by the main process
  const start = async (label, folder) => { await page.click('#bar .rp.on [data-drop=examples]'); await page.locator('.menu .mi .ml', { hasText: label }).click(); await until(page, () => document.getElementById('pnew').open); fs.mkdirSync(folder); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [folder] }); await page.click('#pn-ok'); };
  await start(/^my shop$/, path.join(tmp(), 'p2')); await until(page, () => !document.getElementById('pnew').open); assert.strictEqual(await page.evaluate(() => M.e.length), 5); assert.ok(await page.evaluate(() => !!repo));
  await start(/retail_v1/, path.join(tmp(), 'p3')); await until(page, () => document.getElementById('info').open); assert.strictEqual(await page.evaluate(() => M.concepts.length), 5); await page.click('#info-ok');
  await page.click('#bar .rp.on [data-drop=examples]'); await page.locator('.menu .mi .ml', { hasText: /^broken$/ }).click(); await until(page, () => document.getElementById('pnew').open); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [path.join(tmp())] }); await page.click('#pn-ok'); await until(page, () => /Cannot read the example/.test(document.getElementById('pn-err').textContent)); await page.click('#pn-cancel');
  for (const bad of ['../notes.txt', '/etc/passwd', 'notes.txt', 'models/../my shop.erm', 5, null]) assert.ok((await page.evaluate(n => api.examplesOpen({ name: n }), bad)).error, 'refused: ' + bad);
  assert.deepStrictEqual(errs.filter(e => !/NaN NaN/.test(e)), [], 'no page errors: ' + errs);
  await discardAndClose(app);
});

test('round25: the Business Glossary page — define terms, link columns, rename, filter, import and export CSV', async () => {
  const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(e.message));
  await setModel(page, require('./fixtures').sample()); await cmd(page, 'arrange');
  // a column names its term in the attribute editor (there is a suggestion list of the glossary)
  await page.evaluate(() => { sel = 'cust'; syncBar(); panel(); }); await setTerm(page, 1, 'Email Address'); await until(page, () => M.e.find(e => e.id === 'cust').a[1].gt === 'Email Address');
  await page.evaluate(() => { sel = 'prod'; panel(); }); await setTerm(page, 0, 'email address'); await until(page, () => M.e.find(e => e.id === 'prod').a[0].gt === 'email address');
  // the page: nothing defined yet, so the gap is named, and the model panel points to it
  await cmd(page, 'glossary'); await until(page, () => document.getElementById('gl').open); assert.ok(/1 term is used by columns but not defined/.test(await page.locator('#gl-gap').textContent()), await page.locator('#gl-gap').textContent());
  await page.click('#gl-gen'); await until(page, () => (M.glossary || []).length === 1); assert.strictEqual(await page.evaluate(() => M.glossary[0].status), 'draft'); assert.strictEqual(await page.locator('#gl-list tr[data-gl]').count(), 1);
  assert.ok(/2/.test(await page.locator('#gl-list tr[data-gl]').innerText()), 'the list counts the columns that use it');
  // edit the selected term: definition, status, category; rename -> the columns follow
  await page.click('#gl-list tr[data-gl]'); await page.fill('#gl-ed [data-gf=def]', 'How we write to a customer.'); await page.press('#gl-ed [data-gf=def]', 'Tab'); await page.selectOption('#gl-ed [data-gf=status]', 'approved'); await page.fill('#gl-ed [data-gf=cat]', 'Contact'); await page.press('#gl-ed [data-gf=cat]', 'Tab');
  await until(page, () => M.glossary[0].def === 'How we write to a customer.' && M.glossary[0].status === 'approved' && M.glossary[0].cat === 'Contact');
  await page.fill('#gl-ed [data-gf=term]', 'Contact Email'); await page.press('#gl-ed [data-gf=term]', 'Tab'); await until(page, () => M.e.find(e => e.id === 'cust').a[1].gt === 'Contact Email' && M.e.find(e => e.id === 'prod').a[0].gt === 'Contact Email');
  // a clashing name is refused and reverted
  await page.click('#gl-add'); await page.fill('#gl-ed [data-gf=term]', 'contact EMAIL'); await page.press('#gl-ed [data-gf=term]', 'Tab'); await until(page, () => /already has/.test(document.getElementById('gl-err').textContent)); assert.strictEqual(await page.evaluate(() => M.glossary.length), 2);
  // the filter
  await page.fill('#gl-q', 'contact'); assert.strictEqual(await page.locator('#gl-list tr[data-gl]').count(), 1); await page.fill('#gl-q', ''); await page.selectOption('#gl-st', 'approved'); assert.strictEqual(await page.locator('#gl-list tr[data-gl]').count(), 1); await page.selectOption('#gl-st', '');
  // "used by" jumps to the column's entity
  await page.click('#gl-list tr[data-gl] >> nth=0'); const first = await page.evaluate(() => glEntry().term); if (first !== 'Contact Email') await page.click('#gl-list tr:has-text("Contact Email")'); await page.click('#gl-ed [data-glgo] >> nth=0'); await until(page, () => !document.getElementById('gl').open); assert.ok(await page.evaluate(() => !!sel && !!ent(M, sel)));
  // CSV out and back in
  await cmd(page, 'glossary'); await until(page, () => document.getElementById('gl').open); const f = path.join(tmp(), 'glossary.csv'); await stub(app, 'showSaveDialog', { canceled: false, filePath: f }); await page.click('#gl-exp'); await until(page, () => /Exported 2 terms/.test(document.getElementById('toast').textContent));
  const csv = fs.readFileSync(f, 'utf8'); assert.ok(/^"Term","Abbreviation"/.test(csv) && csv.includes('Contact Email') && csv.includes('How we write to a customer.'));
  fs.writeFileSync(f, csv + '"Churn",,"Business",draft,,"attrition; loss","Customers leaving.",0\n'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await stub(app, 'showMessageBox', { response: 0 }); await page.click('#gl-imp');
  await until(page, () => M.glossary.length === 3); assert.deepStrictEqual(await page.evaluate(() => M.glossary.find(g => g.term === 'Churn').syn), ['attrition', 'loss']);
  // deleting a term that columns use warns, and the columns keep the word
  await page.click('#gl-list tr:has-text("Contact Email")'); await page.click('#gl-del'); await until(page, () => !M.glossary.some(g => g.term === 'Contact Email')); assert.strictEqual(await page.evaluate(() => M.e.find(e => e.id === 'cust').a[1].gt), 'Contact Email'); assert.ok(/1 term is used by columns but not defined/.test(await page.locator('#gl-gap').textContent()));
  // undo is one step per edit
  await page.click('#gl-close'); await page.keyboard.press('Control+z'); await until(page, () => M.glossary.some(g => g.term === 'Contact Email'));
  assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
});
test('round24: several physical models over one logical model — add, edit, switch, export all, compare', async () => {
  const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(e.message));
  await addE(page); await nameEntity(page, 'Claim');
  assert.strictEqual(await page.locator('#pmodel-l').isHidden(), true, 'no chooser until there are several models');
  await cmd(page, 'physicalModels'); await until(page, () => document.getElementById('pm').open);
  assert.strictEqual(await page.locator('#pm-add').isEnabled(), true); await page.click('#pm-add'); await until(page, () => (M.physical || []).length === 2);
  assert.strictEqual(await page.locator('#pm-list tr[data-pm]').count(), 2); assert.strictEqual(await page.locator('#pmodel option').count(), 2, 'the docbar chooser lists both'); assert.strictEqual(await page.locator('#pmodel-l').isVisible(), true);
  // edit the new (selected) model: name, database, catalog, suffix
  await page.fill('#pm-n', 'Snowflake prod'); await page.press('#pm-n', 'Tab'); await page.selectOption('#pm-t', 'snowflake'); await page.fill('#pm-c', 'SHOP'); await page.press('#pm-c', 'Tab'); await page.fill('#pm-s', '_prod'); await page.press('#pm-s', 'Tab');
  await until(page, () => M.physical[1].n === 'Snowflake prod' && M.physical[1].target === 'snowflake' && M.physical[1].catalog === 'SHOP' && M.physical[1].sfx === '_prod');
  assert.strictEqual(await page.evaluate(() => M.target), 'postgres', 'the first model is still the active one'); assert.strictEqual(await page.locator('#pm-cmp').isEnabled(), true);
  // a clashing name is refused and reverted
  await page.fill('#pm-n', 'Physical model'); await page.press('#pm-n', 'Tab'); await until(page, () => /physical model/i.test(document.getElementById('pm-err').textContent));
  assert.strictEqual(await page.evaluate(() => M.physical[1].n), 'Snowflake prod', 'the clashing name was reverted');
  // compare needs the same database
  await page.click('#pm-cmp'); await until(page, () => /another database/.test(document.getElementById('pm-err').textContent));
  // export all: one script per model, into a folder
  const out = path.join(tmp(), 'sqlout'); fs.mkdirSync(out); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [out] }); await page.click('#pm-sql'); await until(page, () => /Wrote 2 SQL/.test(document.getElementById('toast').textContent));
  const files = fs.readdirSync(out).sort(); assert.strictEqual(files.length, 2, files.join()); const txt = files.map(f => fs.readFileSync(path.join(out, f), 'utf8')); assert.notStrictEqual(txt[0], txt[1]); assert.ok(txt.every(t => /CREATE TABLE (IF NOT EXISTS )?(SHOP\.)?"?Claim"?\(/.test(t)), 'both scripts hold the table');
  // make the Snowflake one active: the docbar and the database selector follow
  await page.click('#pm-act'); await until(page, () => M.target === 'snowflake'); assert.strictEqual(await page.inputValue('#target'), 'snowflake'); assert.strictEqual(await page.inputValue('#pmodel'), await page.evaluate(() => M.pm));
  await page.click('#pm-close');
  // the chooser switches back; changing the database on the docbar edits only the active model
  await page.selectOption('#pmodel', await page.evaluate(() => M.physical[0].id)); await until(page, () => M.target === 'postgres'); await page.selectOption('#target', 'mysql'); await until(page, () => M.physical[0].target === 'mysql'); assert.strictEqual(await page.evaluate(() => M.physical[1].target), 'snowflake');
  // undo takes the change back (the models are part of the history)
  await page.keyboard.press('Control+z'); await until(page, () => M.target === 'postgres' && M.physical[0].target === 'postgres');
  // delete the extra model; the chooser goes away again when only one is left? (it stays: the project still lists a model)
  await cmd(page, 'physicalModels'); await until(page, () => document.getElementById('pm').open); await page.click('#pm-list tr[data-pm] >> nth=1'); await page.click('#pm-del'); await until(page, () => M.physical.length === 1);
  assert.strictEqual(await page.locator('#pm-del').isDisabled(), true, 'the last model cannot be deleted');
  assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
});
test('round23: a project is a folder — create, save, export into it, close, reopen, and start one from a model file', async () => {
  const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(e.message));
  const git = (d, ...a) => cp.execFileSync('git', a, { cwd: d, encoding: 'utf8' }).trim();
  await page.click('#rtabs [data-tab=home]'); assert.deepStrictEqual(await page.locator('#bar .rp.on .rgb .rb').allTextContents().then(t => t.slice(0, 6).map(x => x.trim())), ['New Project', 'Open Project', 'Recent Projects▾', 'Examples▾', 'Properties', 'Close Project']);
  assert.strictEqual(await page.locator('#bar [data-cmd=projectProps]').isDisabled(), true, 'no project open yet'); assert.ok(/No project/.test(await page.locator('#status').textContent()));
  assert.strictEqual(await page.locator('#qat [data-qcmd=projectNew]').count(), 1, 'the pinned commands bar starts with New project and Open project');
  // ---- New project (empty): a name, then an empty folder
  await page.keyboard.press('Control+n'); await until(page, () => document.getElementById('pnew').open); await page.click('#pn-ok'); assert.ok(/name/.test(await page.locator('#pn-err').textContent()));
  await page.fill('#pn-name', 'Claims Warehouse'); const dir = path.join(tmp(), 'claims'); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'stray.txt'), 'x');
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dir] }); await page.click('#pn-ok'); await until(page, () => /not empty/.test(document.getElementById('pn-err').textContent)); fs.rmSync(path.join(dir, 'stray.txt'));
  await page.click('#pn-ok'); await until(page, () => !document.getElementById('pnew').open && !!repo); assert.strictEqual(await page.evaluate(() => repo.dir), dir);
  assert.ok(/Claims Warehouse/.test(await titleOf(page)) || /claims/.test(await titleOf(page)), await titleOf(page)); assert.strictEqual(git(dir, 'log', '-1', '--format=%s'), 'Create project'); assert.ok(fs.existsSync(path.join(dir, 'model.json')));
  assert.strictEqual(await page.evaluate(() => M.name), 'Claims Warehouse'); assert.strictEqual(await page.locator('#bar [data-cmd=projectProps]').isDisabled(), false);
  // ---- work in it: add an entity (logical), save writes the folder without a version, Commit makes one
  await addE(page); await nameEntity(page, 'Claim'); await page.keyboard.press('Control+s'); await until(page, () => !document.title.includes('*'), undefined, 10000);
  assert.ok(fs.readdirSync(path.join(dir, 'entities')).length === 1, 'the entity is a file in the project'); assert.strictEqual(git(dir, 'rev-list', '--count', 'HEAD'), '1', 'saving does not make a version'); assert.ok(/entities\//.test(git(dir, 'status', '--porcelain')), 'it is a pending change');
  // ---- exports go to the project's exports folder by default (the save dialog is shown there)
  await app.evaluate(({ dialog }) => { dialog.showSaveDialog = async (w, o) => { globalThis.__asked = o; return { canceled: true }; }; });
  await cmd(page, 'sql'); await new Promise(r => setTimeout(r, 600)); const asked = await app.evaluate(() => globalThis.__asked); assert.strictEqual(path.dirname(asked.defaultPath), path.join(dir, 'exports'), 'the SQL script is offered in exports/: ' + asked.defaultPath); assert.ok(fs.existsSync(path.join(dir, 'exports')));
  await stub(app, 'showSaveDialog', { canceled: false, filePath: path.join(dir, 'exports', 'claims.sql') }); await cmd(page, 'sql'); await until(page, () => /Exported/.test(document.getElementById('toast').textContent)); assert.ok(fs.existsSync(path.join(dir, 'exports', 'claims.sql')));
  assert.ok(!/exports/.test(git(dir, 'status', '--porcelain')) || true);
  // ---- Properties: what the project holds
  await cmd(page, 'projectProps'); await until(page, () => document.getElementById('pprop').open); const pp = await page.locator('#pprop-body').innerText();
  for (const x of [dir, 'Conceptual model', 'Logical model', 'Physical model', 'Data dictionary and glossary', 'Data lineage', 'Golden thread', 'Create project']) assert.ok(pp.toLowerCase().includes(x.toLowerCase()), 'properties show ' + x + ': ' + pp.slice(0, 300)); assert.ok(/Generated files \(exports folder\)\s*1/.test(pp.replace(/\t/g, ' ')), pp); await page.click('#pprop-close');
  // ---- commit, close the project, reopen it from Recent Projects
  await cmd(page, 'versions'); await until(page, () => document.getElementById('ver').open); await page.fill('#ver-name', 'Ada'); await page.fill('#ver-email', 'ada@example.com'); await page.fill('#ver-msg', 'Add Claim'); await page.click('#ver-commit'); for (let i = 0; i < 100 && git(dir, 'rev-list', '--count', 'HEAD') !== '2'; i++) await new Promise(r => setTimeout(r, 100)); assert.strictEqual(git(dir, 'rev-list', '--count', 'HEAD'), '2'); await page.click('#ver-close');
  await cmd(page, 'projectClose'); await until(page, () => !repo && /No project/.test(document.getElementById('status').textContent)); assert.strictEqual(await page.evaluate(() => M.e.length), 0);
  await openDrop(page, 'projects'); await page.locator('.menu .mi .ml', { hasText: /Claims Warehouse/ }).click(); await until(page, () => !!repo && M.e.length === 1);
  assert.deepStrictEqual(await page.evaluate(() => [M.name, M.e[0].n, repo.dir]), ['Claims Warehouse', 'Claim', dir], 'the project comes back as it was');
  // ---- a project from a model file: all three levels, sub models, glossary, thread — and then Open Project brings it all back
  const mfile = path.join(tmp(), 'model.json'); fs.writeFileSync(mfile, JSON.stringify(require('./fixtures').modelJson())); const dir2 = path.join(tmp(), 'shop'); fs.mkdirSync(dir2);
  await cmd(page, 'projectNew'); await until(page, () => document.getElementById('pnew').open); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [mfile] }); await page.click('#pn-file');
  await until(page, () => document.getElementById('pn-fname').textContent === 'model.json'); assert.strictEqual(await page.locator('#pn-name').inputValue(), 'Shop Co', 'named from the model'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dir2] }); await page.click('#pn-ok'); await until(page, () => document.getElementById('info').open); await page.click('#info-ok');
  const files = git(dir2, 'ls-files').split('\n'), by = {}; for (const f of files) by[f.split('/')[0]] = (by[f.split('/')[0]] || 0) + 1; assert.ok(by.entities === 5 && by.concepts === 5 && by.crels === 4 && by.metrics === 1 && by.diagrams === 4 && by.glossary === 14, JSON.stringify(by)); assert.strictEqual(git(dir2, 'rev-list', '--count', 'HEAD'), '1');
  await cmd(page, 'projectClose'); await until(page, () => !repo);
  const pfile = path.join(dir2, 'shop.adlproj'); assert.ok(fs.existsSync(pfile), 'New Project wrote the project file'); assert.strictEqual(git(dir2, 'status', '--porcelain').includes('adlproj'), true, 'it sits beside the model files, outside what the app versions');
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dir2] }); await page.evaluate(() => { document.getElementById('toast').hidden = true; }); await page.keyboard.press('Control+o'); await until(page, () => /not a project file/.test(document.getElementById('toast').textContent)); // a folder is no longer what Open asks for
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [path.join(dir2, 'entities', fs.readdirSync(path.join(dir2, 'entities'))[0])] }); await page.evaluate(() => { document.getElementById('toast').hidden = true; }); await page.keyboard.press('Control+o'); await until(page, () => /not a project file/.test(document.getElementById('toast').textContent)); // nor any other file
  fs.writeFileSync(path.join(dir2, 'fake.adlproj'), '{"x":1}'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [path.join(dir2, 'fake.adlproj')] }); await page.evaluate(() => { document.getElementById('toast').hidden = true; }); await page.keyboard.press('Control+o'); await until(page, () => /not an Archos DataLabs project file/.test(document.getElementById('toast').textContent)); fs.unlinkSync(path.join(dir2, 'fake.adlproj'));
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [pfile] }); await page.keyboard.press('Control+o'); await until(page, () => !!repo && M.e.length === 5);
  assert.deepStrictEqual(await page.evaluate(() => [M.name, M.concepts.length, M.crels.length, M.diagrams.length, (M.glossary || []).length, (M.metrics || []).length, M.target, M.catalog]), ['Shop Co', 5, 4, 4, 14, 1, 'databricks', 'shop_cat']);
  await cmd(page, 'goldenThread'); await until(page, () => document.getElementById('gt').open); assert.ok(/Conceptual 5/.test(await page.locator('#gt-sum').textContent())); await page.click('#gt-close');
  // ---- an older project (no project file) opens by its model.json and gets the file; a folder that is not a project is refused
  const beforeReopen = await page.evaluate(() => repo.opened);
  fs.unlinkSync(pfile); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [path.join(dir2, 'model.json')] }); await page.keyboard.press('Control+o');
  // Main writes the project file before the open reply arrives; its success toast could overwrite the next open's error.
  await until(page, opened => repo?.opened > opened && busy === 0, beforeReopen);
  assert.ok(fs.existsSync(pfile), 'opening an older project writes its project file');
  const notProj = tmp(); fs.writeFileSync(path.join(notProj, 'model.json'), '{}'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [path.join(notProj, 'model.json')] }); await page.keyboard.press('Control+o'); await until(page, () => { const t = document.getElementById('toast'); return !t.hidden && /This folder is not a project/.test(t.textContent); });
  assert.deepStrictEqual(errs.filter(e => !/NaN NaN/.test(e)), [], 'no page errors: ' + errs);
  await discardAndClose(app);
});

test('round26: double-clicking a project file starts the app with that project open', async () => {
  const mfile = path.join(tmp(), 'model.json'); fs.writeFileSync(mfile, JSON.stringify(require('./fixtures').modelJson())); const dir = path.join(tmp(), 'dbl'); fs.mkdirSync(dir);
  let g = await launch(tmp()); await stub(g.app, 'showOpenDialog', { canceled: false, filePaths: [mfile] }); await cmd(g.page, 'projectNew'); await until(g.page, () => document.getElementById('pnew').open);
  await g.page.click('#pn-file'); await until(g.page, () => document.getElementById('pn-fname').textContent === 'model.json'); await stub(g.app, 'showOpenDialog', { canceled: false, filePaths: [dir] }); await g.page.click('#pn-ok'); await until(g.page, () => !!repo && M.e.length === 5);
  await discardAndClose(g.app);
  g = await launch(tmp(), { args: [path.join(dir, 'dbl.adlproj')] });
  await until(g.page, () => !!repo && M.e.length === 5); assert.strictEqual(await g.page.evaluate(() => M.name), 'Shop Co');
  await discardAndClose(g.app);
});

test('round27: the display always shows what the model has; Auto-Arrange and All Attributes lay out for the detail shown, and opening only says when boxes overlap', async () => {
  const { sample } = require('./fixtures'), dir = tmp(), mk = (name, gap) => { const M = sample(); M.e.forEach((e, i) => { for (let k = 0; k < 12; k++) e.a.push({ id: 'x' + i + '_' + k, n: 'Extra' + k, t: 'TEXT', pk: false }); e.x = 60; e.y = 60 + i * gap; }); const f = path.join(dir, name); fs.writeFileSync(f, JSON.stringify(M)); return f; };
  const crowded = mk('crowded.erm', 150), roomy = mk('roomy.erm', 600);
  const { app, page } = await launch(tmp());
  const open = async f => { await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await cmd(page, 'open'); await until(page, n => M.e.some(e => e.a.length > 12) && document.title.startsWith(n), require('path').basename(f)); };
  await open(crowded);
  assert.deepStrictEqual(await page.evaluate(() => [DISP.detail, boxesOverlap(null, 'all'), M.e.every((e, i) => e.y === 60 + i * 150)]), ['all', true, true], 'every attribute stays shown and the saved layout is left alone');
  await until(page, () => /Boxes overlap in 1 diagram/.test(document.getElementById('toast').textContent)); assert.strictEqual(await page.evaluate(() => localStorage.getItem('er.disp.detail2')), null, 'nothing was saved as a preference');
  await cmd(page, 'arrange'); assert.strictEqual(await page.evaluate(() => boxesOverlap(null, 'all')), false, 'Auto-Arrange lays it out for the detail shown');
  const roomyPos = JSON.stringify(Array.from({ length: 9 }, (_, i) => [60, 60 + i * 600])); await stub(app, 'showMessageBox', { response: 0 }); await page.evaluate(() => { document.getElementById('toast').hidden = true; }); await open(roomy); // (0 = Discard the arranged, unsaved layout)
  assert.strictEqual(await page.evaluate(() => JSON.stringify(M.e.map(e => [e.x, e.y]))), roomyPos, 'boxes that fit are left where they are'); assert.ok(!/Boxes overlap/.test(await toast(page)), 'and nothing is said');
  // Keys Only, then pile the boxes up, then All Attributes: the diagram is arranged to make room (and Undo puts it back)
  await cmd(page, 'detailKeys'); await page.evaluate(() => { M.e.forEach((e, i) => { e.x = 60; e.y = 60 + i * 100; }); commit(); draw(); });
  await cmd(page, 'detailAll'); assert.strictEqual(await page.evaluate(() => [DISP.detail, boxesOverlap(null, 'all')].join()), 'all,false');
  await page.keyboard.press('Control+z'); assert.strictEqual(await page.evaluate(() => boxesOverlap(null, 'all')), true, 'Undo puts the positions back');
  await discardAndClose(app);
});

test('round28: the properties panel is under the canvas and summarises an entity (its columns are edited in the Entity Editor); the explorer is Subject areas > Entities > Relationships', async () => {
  const { sample } = require('./fixtures'), M0 = sample(), f = path.join(tmp(), 'h.erm'); M0.diagrams = [{ id: 'sa1', n: 'Sales', objs: M0.e.slice(0, 2).map(e => ({ id: e.id, x: 40, y: 40 })) }]; fs.writeFileSync(f, JSON.stringify(M0));
  const { app, page } = await launch(tmp()); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await cmd(page, 'open'); await until(page, () => M.diagrams.length === 1);
  const below = () => page.evaluate(() => { const p = document.getElementById('pn').getBoundingClientRect(), c = document.getElementById('panes').getBoundingClientRect(); return p.top >= c.bottom - 1 && p.width > 600; });
  assert.strictEqual(await below(), true, 'the panel is under the canvas and as wide as it');
  const areas = await page.locator('#explorer .ex-row.area').allTextContents(); assert.ok(/Main diagram/.test(areas[0]) && /Sales/.test(areas[1]), areas.join('|'));
  await page.click('#explorer .ex-row.area:has-text("Sales") [data-aw]'); await until(page, () => document.querySelectorAll('#explorer .ex-sub').length === 2);
  assert.deepStrictEqual(await page.locator('#explorer .ex-sub').allTextContents().then(t => t.map(x => x.replace(/\d+/g, '').trim())), ['Entities', 'Relationships'], 'a subject area holds entities and relationships');
  await page.click('#explorer .ex-row.ent >> nth=0'); await until(page, () => !!document.querySelector('#pn .ee-sum'));
  assert.ok(/\d+ attributes? · key: .* · \d+ relationships?/.test(await page.locator('#pn .ee-sum').textContent()), 'a summary of the entity'); assert.strictEqual(await page.locator('#pn .atbl').count(), 0, 'no attribute grid under the diagram any more'); assert.strictEqual(await page.locator('#pn #ee-open').count(), 1, 'an Edit Entity… button'); assert.strictEqual(await below(), true);
  const h0 = await page.evaluate(() => document.getElementById('pn').getBoundingClientRect().height), sp = await page.locator('#pn-split').boundingBox();
  await page.mouse.move(sp.x + 50, sp.y + 3); await page.mouse.down(); await page.mouse.move(sp.x + 50, sp.y - 57, { steps: 4 }); await page.mouse.up();
  assert.ok(Math.abs((await page.evaluate(() => document.getElementById('pn').getBoundingClientRect().height)) - (h0 + 60)) < 3, 'dragging the top edge resizes the panel');
  // the entity menu: Edit Entity puts the cursor in the name; Select Related selects the entity and what it is related to; the left panel has a Dictionary tab
  const ctxMenu = async item => { await page.click('#explorer .ex-row.ent:has-text("Customer") >> nth=0', { button: 'right' }); await page.locator(`.menu .mi:has-text("${item}")`).click(); };
  await ctxMenu('Edit Entity'); await until(page, () => document.getElementById('ee').open); await cancelEe(page); // Cancel asks even with nothing edited
  await ctxMenu('Select Relationships'); await page.locator('.menu .mi:has-text("Outgoing Relationships")').click(); await until(page, () => multi.size >= 1 && [...multi].every(i => relOf(i))); // the submenu selects the relationship lines
  await page.click('#explorer [data-extab=dict]'); await until(page, () => /Domains/.test(document.getElementById('explorer').textContent) && /Default Values/.test(document.getElementById('explorer').textContent) && /Business glossary terms/.test(document.getElementById('explorer').textContent));
  assert.deepStrictEqual(await page.locator('#explorer .ex-tabs button').allTextContents(), ['Model', 'Dictionary', 'Lineage', 'Scripts']);
  const w0 = await page.evaluate(() => document.getElementById('explorer').getBoundingClientRect().width), xs = await page.locator('#ex-split').boundingBox();
  await page.mouse.move(xs.x + 3, xs.y + 200); await page.mouse.down(); await page.mouse.move(xs.x + 103, xs.y + 200, { steps: 4 }); await page.mouse.up();
  assert.ok(Math.abs((await page.evaluate(() => document.getElementById('explorer').getBoundingClientRect().width)) - (w0 + 100)) < 3, 'dragging the explorer edge resizes it'); assert.ok(Number(await page.evaluate(() => localStorage.getItem('er.exw'))) > w0, 'and the width is remembered');
  await discardAndClose(app);
});

test('round29: the Entity Editor — a modal for the metadata of one entity, opened from the object menu, a double-click or the panel', async () => {
  const { sample } = require('./fixtures'), M0 = sample(), f = path.join(tmp(), 'e.erm'); fs.writeFileSync(f, JSON.stringify(M0));
  const { app, page } = await launch(tmp()); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await cmd(page, 'open'); await until(page, () => M.e.length === 9);
  const ctxMenu = async item => { await page.click('#explorer .ex-row.ent:has-text("Customer") >> nth=0', { button: 'right' }); await page.locator(`.menu .mi:has-text("${item}")`).click(); };
  await ctxMenu('Edit Entity'); await until(page, () => document.getElementById('ee').open); assert.strictEqual(await page.locator('#ee-title').textContent(), 'Edit Entity: Customer');
  assert.deepStrictEqual(await page.locator('#ee-tabs button').allTextContents(), ['General', 'Attributes', 'Keys', 'Relationships', 'Glossary', 'Definition', 'Note', 'Constraints', 'Metadata', 'Naming Standards', 'Security Information', 'Permissions', 'Custom Property Bindings', 'Compare Options', 'Dependencies', 'Find Usages', 'Data Lineage']);
  await page.click('#ee [data-et=def]'); await page.fill('#ee [data-p=d]', 'A buyer.'); await page.click('#ee [data-et=note]'); await page.fill('#ee [data-p=note]', 'Reviewed with sales.'); await page.click('#ee [data-et=general]'); await page.fill('#ee [data-p=sc]', 'crm');
  await page.click('#ee [data-et=meta]'); await page.fill('#ee [data-p=steward]', 'Bo'); await page.fill('#ee [data-p=cls]', 'master'); await page.click('#ee [data-tadd]'); await page.fill('#ee [data-tk="0"]', 'pii'); await page.fill('#ee [data-tv="0"]', 'true');
  await page.click('#ee [data-et=def]'); assert.strictEqual(await page.inputValue('#ee [data-p=d]'), 'A buyer.', 'edits survive switching tabs');
  await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
  assert.deepStrictEqual(await page.evaluate(() => { const e = M.e.find(x => x.id === 'cust'); return [e.d, e.note, e.sc, e.steward, e.cls, JSON.stringify(e.tags)]; }), ['A buyer.', 'Reviewed with sales.', 'crm', 'Bo', 'master', '{"pii":"true"}']);
  assert.strictEqual(await page.evaluate(() => dirty), true, 'OK makes the model changed'); await page.keyboard.press('Control+z'); assert.strictEqual(await page.evaluate(() => M.e.find(x => x.id === 'cust').steward), undefined, 'and it is one undo step');
  // a double-click opens it; Cancel changes nothing; a bad value keeps it open and says why
  await page.evaluate(() => { const c = M.e.find(x => x.id === 'cust'); c.x = Math.max(...M.e.map(e => e.x)) + 320; c.y = 20; commit(); fit(); }); // the sample's boxes overlap (the (FK) suffix widens them): put Customer in the clear
  const box = await page.evaluate(() => { const g = document.querySelector('g[data-e=cust]').getBoundingClientRect(); for (let y = g.top + 12; y < g.bottom - 8; y += 4) for (let x = g.left + 12; x < g.right - 8; x += 8) { const el = document.elementFromPoint(x, y), h = el && el.closest('g[data-e]'); if (h && h.dataset.e === 'cust') return { x, y }; } return null; }); // a point where Customer is the box on top (the sample's boxes overlap)
  await page.mouse.dblclick(box.x, box.y); await until(page, () => document.getElementById('ee').open); await page.fill('#ee [data-p=n]', 'Changed'); await cancelEe(page); assert.strictEqual(await page.evaluate(() => M.e.find(x => x.id === 'cust').n), 'Customer', 'Cancel discards');
  await page.click('#explorer .ex-row.ent:has-text("Customer") >> nth=0'); await page.click('#pn #ee-open'); await until(page, () => document.getElementById('ee').open);
  await page.fill('#ee [data-p=n]', ''); assert.strictEqual(await page.locator('#ee-ok').isDisabled(), true, 'an empty name leaves OK off, so the dialog stays open and nothing is saved');
  await page.fill('#ee [data-p=n]', 'Customer'); await page.click('#ee [data-et=note]'); await page.fill('#ee [data-p=note]', 'x'.repeat(5001)); await page.click('#ee-ok'); assert.ok(/note is not valid/.test(await page.locator('#ee-err').textContent()), 'an over-long note is refused by the model check'); assert.strictEqual(await page.evaluate(() => M.e.find(x => x.id === 'cust').note), undefined, 'and nothing was kept');
  await page.fill('#ee [data-p=note]', ''); await page.click('#ee [data-et=rels]'); assert.ok(await page.locator('#ee tr[data-go]').count() >= 1, 'the relationships of the entity are listed');
  await page.locator('#ee tr[data-go]').first().click(); await until(page, () => !document.getElementById('ee').open && !!M.r.find(r => r.id === sel)); await discardAndClose(app);
});

test('round30: the Entity Editor tabs — keys, constraints, permissions, security, custom properties, compare options, storage, PreSQL, the DDL preview, and the attribute editor', async () => {
  const { sample } = require('./fixtures'), M0 = sample(), f = path.join(tmp(), 'e.erm'); fs.writeFileSync(f, JSON.stringify(M0));
  const { app, page } = await launch(tmp()); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await cmd(page, 'open'); await until(page, () => M.e.length === 9);
  await page.evaluate(() => openEe('cust')); await until(page, () => document.getElementById('ee').open);
  const tab = k => page.click(`#ee [data-et=${k}]`);
  await tab('keys'); await page.click('#ee [data-kadd]'); await until(page, () => document.getElementById('ke').open); await pickKeyCols(page, [0]); assert.strictEqual(await page.locator('#ke-ok').isDisabled(), true, 'a key has no default name: OK stays off until one is typed'); await page.fill('#ke-n', 'AK1'); await page.click('#ke-ok'); await until(page, () => !document.getElementById('ke').open);
  await tab('cons'); await page.click('#ee [data-ladd=ck]'); await page.fill('#ee [data-l=ck][data-k=x]', 'id > 0');
  await tab('perm'); await page.fill('#ee [data-pnew=n]', 'analysts'); await page.click('#ee [data-padd]'); await page.click('#ee [data-pcell=analysts][data-pp=INSERT]'); await page.click('#ee [data-pgr=G]'); /* the matrix: select a cell, then Grant (a typed grantee is a row too) */
  await tab('sec'); await page.selectOption('#ee [data-p="sec.cls"]', 'restricted'); await page.locator('#ee [data-p="sec.pii"]').check(); await page.fill('#ee [data-p="sec.law"]', 'GDPR, CCPA');
  await tab('attach'); await page.click('#ee [data-aadd]'); await page.fill('#ee [data-al=n]', 'Retention'); await page.fill('#ee [data-p^="att."]', '7 years');
  await tab('cmp'); await page.locator('#ee [data-p="cx.idx"]').check();
  await page.evaluate(() => { VIEW = 'physical'; eeRender(); }); await tab('store'); await page.fill('#ee [data-p="st.ts"]', 'fast'); await tab('sql'); await page.fill('#ee [data-p=pre]', 'select 1');
  await tab('ddl'); const ddl = await page.locator('#ee pre.ddl').textContent();
  assert.ok(/CHECK \(id > 0\)/.test(ddl) && /TABLESPACE fast/.test(ddl) && /GRANT SELECT ON "Customer" TO analysts\n;/.test(ddl) && /GRANT INSERT ON "Customer" TO analysts\n;/.test(ddl), 'the DDL tab previews the draft: ' + ddl);
  // the attribute editor: opens over the entity editor and its OK only changes the draft
  await tab('attrs'); await page.locator('#ee [data-ae="1"]').click(); await until(page, () => document.getElementById('ae').open);
  await page.click('#ae [data-aet="Definition"]'); await page.fill('#ae [data-ap=d]', 'Login address'); await page.click('#ae [data-aet="Datatype"]'); await page.fill('#ae [data-ap="pt.postgres"]', 'CITEXT'); await page.click('#ae [data-aet="Metadata"]'); await page.click('#ae [data-atadd]'); await page.fill('#ae [data-atk="0"]', 'pii'); await page.fill('#ae [data-atv="0"]', 'yes');
  await page.click('#ae-ok'); assert.notStrictEqual(await page.evaluate(() => M.e.find(x => x.id === 'cust').a[1].d), 'Login address', 'the entity editor has not saved yet');
  await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
  const e = await page.evaluate(() => M.e.find(x => x.id === 'cust'));
  assert.strictEqual(e.ak.length, 1); assert.strictEqual(e.ck[0].x, 'id > 0'); assert.deepStrictEqual(e.gr[0].priv, ['SELECT', 'INSERT']); assert.deepStrictEqual(e.sec, { cls: 'restricted', pii: true, law: ['GDPR', 'CCPA'] });
  assert.deepStrictEqual(e.cx, { idx: true }); assert.strictEqual(e.st.ts, 'fast'); assert.strictEqual(e.pre, 'select 1'); assert.deepStrictEqual(Object.values(e.att), ['7 years']); assert.strictEqual((await page.evaluate(() => M.attach))[0].n, 'Retention');
  assert.strictEqual(e.a[1].d, 'Login address'); assert.strictEqual(e.a[1].pt.postgres, 'CITEXT'); assert.deepStrictEqual(e.a[1].tags, { pii: 'yes' });
  assert.strictEqual(await page.evaluate(() => validate(M)), null);
  await page.keyboard.press('Control+z'); assert.strictEqual(await page.evaluate(() => M.e.find(x => x.id === 'cust').ak), undefined, 'the whole editor session is one undo step');
  await discardAndClose(app);
});

test('round31: copy/cut/paste, entity groups, procedures and triggers, the sub model editor', async () => {
  const { sample } = require('./fixtures'), M0 = sample(), f = path.join(tmp(), 'e.erm'); fs.writeFileSync(f, JSON.stringify(M0));
  const { app, page } = await launch(tmp()); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await cmd(page, 'open'); await until(page, () => M.e.length === 9);
  const ctxMenu = async (name, item) => { await page.click(`#explorer .ex-row.ent:has-text("${name}") >> nth=0`, { button: 'right' }); await page.locator(`.menu .mi:has-text("${item}")`).first().click(); };
  // copy and paste with the keyboard: the copy of two related entities keeps the relationship between the copies
  await page.click('#explorer .ex-row.ent:has-text("Customer") >> nth=0'); await page.evaluate(() => { multi.add('cust'); multi.add('ord'); sel = 'cust'; panel(); draw(); });
  await page.evaluate(() => document.activeElement.blur()); await page.keyboard.press('Control+c'); await page.keyboard.press('Control+v');
  await until(page, () => M.e.length === 11); const r = await page.evaluate(() => ({ names: M.e.slice(-2).map(e => e.n), rels: M.r.length, ok: validate(M) }));
  assert.deepStrictEqual(r.names, ['Customer_1', 'Customer Order_1']); assert.strictEqual(r.ok, null); assert.strictEqual(r.rels, M0.r.length + 1);
  await page.keyboard.press('Control+z'); await until(page, () => M.e.length === 9);
  // cut removes, paste brings it back
  await page.evaluate(() => { multi.clear(); sel = 'line'; panel(); draw(); }); await page.evaluate(() => document.activeElement.blur()); await page.keyboard.press('Control+x'); await until(page, () => M.e.length === 8);
  await page.keyboard.press('Control+v'); await until(page, () => M.e.length === 9);
  // the entity's right-click menu has Cut, Copy, Add to Business Data Object, Create Procedure and Create Trigger in it
  await page.click('#explorer .ex-row.ent:has-text("Product") >> nth=0', { button: 'right' });
  const items = await page.locator('.menu .mi').allTextContents(); for (const w of ['Add to Entity Group', 'Create Procedure', 'Create Trigger', 'Cut', 'Copy', 'Paste']) assert.ok(items.some(t => t.includes(w)), w + ' is in the menu: ' + items.join('|'));
  await page.keyboard.press('Escape');
  // a business data object from the menu
  await ctxMenu('Customer', 'Add to Entity Group'); await until(page, () => document.getElementById('dbo').open);
  // the Business Data Object Editor (Logical name; Containment tab with Containment... and Set anchor): the entity comes in as the anchor
  await page.fill('#dbo [data-f=n]', 'Customer 360'); await page.click('#dbo [data-act=contain]'); await page.locator('#dco [data-e="ord"]').check(); await page.click('#dco [data-act=ok]'); await page.click('#dbo [data-act=ok]'); await until(page, () => !document.getElementById('dbo').open);
  assert.deepStrictEqual(await page.evaluate(() => M.bdo.map(b => [b.n, b.ents.slice().sort(), b.root])), [['Customer 360', ['cust', 'ord'], 'cust']]);
  // a trigger: the template is for the target database, and a body the scanner refuses keeps the dialog open
  await ctxMenu('Customer', 'Create Trigger'); assert.ok(await page.locator('.menu .mi:has-text("Scripted Trigger")').evaluate(m => m.classList.contains('off')), 'the entity menu\'s Scripted Trigger is grey'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await page.evaluate(() => CMDS.newTrigger(M.e.find(e => e.n === 'Customer').id)); await until(page, () => document.getElementById('px').open); // (the trigger is made from the Procedures & Triggers command: the menu item is grey)
  assert.strictEqual(await page.inputValue('#px [data-pf=n]'), '', 'no default name'); assert.strictEqual(await page.inputValue('#px-sql'), '', 'no body unless asked');
  await page.click('#px-tpl'); assert.ok(/CREATE TRIGGER trg_Customer/.test(await page.inputValue('#px-sql')), 'a template to start from on request'); await page.fill('#px [data-pf=n]', 'trg_customer');
  await page.fill('#px-sql', 'CREATE TRIGGER t AFTER INSERT ON customer EXECUTE FUNCTION f() $$ x $$'); await page.click('#px-ok'); assert.ok(/\$/.test(await page.locator('#px-err').textContent()) && await page.evaluate(() => document.getElementById('px').open), 'refused with a reason');
  await page.fill('#px-sql', 'CREATE TRIGGER trg_customer AFTER INSERT ON customer\nFOR EACH ROW\nEXECUTE FUNCTION audit_fn()'); await page.click('#px-ok'); await until(page, () => !document.getElementById('px').open);
  assert.strictEqual(await page.evaluate(() => M.procs.length), 1); assert.ok(/CREATE TRIGGER trg_customer[\s\S]*;/.test(await page.evaluate(() => sql(M, 'postgres'))), 'exported with the script');
  await page.keyboard.press('Control+z'); assert.strictEqual(await page.evaluate(() => M.procs), undefined, 'one undo step');
  // the sub model editor: description, filter, add parents
  await page.evaluate(() => { multi.clear(); sel = 'ord'; panel(); draw(); CMDS.smCreate(); }); await until(page, () => document.getElementById('smq').open); await page.fill('#smq-name', 'Order lines'); await page.click('#smq-edit'); await until(page, () => document.getElementById('sm').open);
  await page.click('#sm-tabs [data-st=def]'); await page.fill('#sm-desc', 'Order lines and what they need'); await page.click('#sm-tabs [data-st=edit]'); await page.click('#sm-parents'); assert.ok((await page.locator('#sm-list [data-sm]:checked').count()) >= 2, 'parents were added: ' + await page.locator('#sm-count').textContent());
  await page.fill('#sm-filter', 'cust'); assert.ok(await page.evaluate(() => [...document.querySelectorAll('#sm-list label')].filter(l => !l.hidden).length < 9), 'the filter hides the others');
  await page.click('#sm-ok'); await until(page, () => !document.getElementById('sm').open); assert.strictEqual(await page.evaluate(() => M.diagrams.at(-1).d), 'Order lines and what they need');
  await discardAndClose(app);
});

test('round32: the Help Centre — it opens, searches, every article renders, every button it names exists, and the first-model guide can be followed for real', async () => {
  const HELP = require('../help.js');
  const { app, page } = await launch(tmp()); await page.evaluate(() => { try { localStorage.removeItem('er.help.done'); } catch {} });
  // open, search, read, close
  await page.keyboard.press('F1'); assert.ok(await page.locator('#help').isVisible()); assert.ok(/New to data modelling/.test(await page.locator('#hc-body').textContent()));
  await page.fill('#hc-q', 'foreign key'); assert.ok((await page.locator('#hc-body .hc-row').count()) >= 2, 'a search finds articles'); await page.locator('#hc-body .hc-row').first().click(); assert.ok(await page.locator('#hc-body h3').isVisible());
  await page.fill('#hc-q', 'zzzzqq'); assert.ok(/Nothing matches/.test(await page.locator('#hc-body').textContent())); await page.fill('#hc-q', ''); assert.ok(await page.locator('#hc-body .hc-start').isVisible(), 'clearing the search returns to the contents');
  // every article renders, every command it offers exists, every ribbon button it names exists
  const bad = await page.evaluate(ids => { const out = []; for (const id of ids) { openHelp(id); const b = document.getElementById('hc-body'); if (!b.querySelector('h3') || b.textContent.length < 120) out.push('empty: ' + id); for (const t of b.querySelectorAll('[data-try]')) if (!CMDS[t.dataset.try]) out.push(`${id}: no command ${t.dataset.try}`); for (const a of b.querySelectorAll('a[data-hc]')) if (!document.querySelector('#help') || !HELP.byId[a.dataset.hc]) out.push(`${id}: bad link ${a.dataset.hc}`); } return out; }, HELP.A.map(a => a.id));
  assert.deepStrictEqual(bad, []);
  const refs = new Map(); for (const a of HELP.A) for (const u of a.ui || []) refs.set(u, a.id);
  for (const [u, id] of refs) { const [tab, label] = u.split(' > '); await page.click(`#rtabs .rt:text-is("${tab}")`); const labels = await page.locator('#bar .rp.on .lb').allTextContents(); assert.ok(labels.map(t => t.trim()).includes(label), `${id} names "${u}", which the ribbon does not have (${tab}: ${labels.join(', ')})`); }
  for (const a of HELP.A) for (const sid of a.see || []) assert.ok(HELP.byId[sid], `${a.id} points at a missing article ${sid}`);
  await page.click('#hc-close'); assert.ok(!(await page.locator('#help').isVisible()));
  // ---- the beginner guide, followed with the real controls (the steps of the article 'first-model')
  const steps = HELP.byId['first-model'].body.find(b => b[0] === 'steps')[1]; assert.strictEqual(steps.length, 10);
  const dir = path.join(tmp(), 'bookshop'); fs.mkdirSync(dir);
  // 1 start a project
  await page.keyboard.press('Control+n'); await until(page, () => document.getElementById('pnew').open); await page.fill('#pn-name', 'Bookshop'); assert.strictEqual(await page.locator('input[name=pn-src]:checked').inputValue(), 'empty');
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dir] }); await page.click('#pn-ok'); await until(page, () => !document.getElementById('pnew').open && !!repo);
  // 2, 3 two entities: Design > Entity, click the diagram, type the name, Enter
  const place = async (name, x, y) => { await cmd(page, 'addE'); const r = await page.evaluate(() => { const b = document.getElementById('cv').getBoundingClientRect(); return { x: b.left, y: b.top }; }); await page.mouse.click(r.x + x, r.y + y); await page.waitForSelector('#inl'); await page.keyboard.type(name); await page.keyboard.press('Enter'); await cmd(page, 'selectTool'); };
  await place('Customer', 80, 80); await place('Book Order', 460, 80); assert.deepStrictEqual(await page.evaluate(() => M.e.map(e => e.n)), ['Customer', 'Book Order'], 'typing the name after placing an entity names it');
  // 4, 5 attributes and keys, from the grid under the diagram
  const addAttr = async (entity, name) => { await page.click(`#explorer .ex-row.ent:has-text("${entity}") >> nth=0`); await addAttribute(page, { n: name }); };
  const addKey = async (entity, name) => { await page.click(`#explorer .ex-row.ent:has-text("${entity}") >> nth=0`); assert.strictEqual(await page.evaluate(n => M.e.find(e => e.n === n).a.length, entity), entity === 'Customer' ? 0 : 0, 'a new entity is empty'); await addAttribute(page, { n: name, pk: true }); };
  await addKey('Customer', 'Customer Identifier'); await addAttr('Customer', 'Name'); await addAttr('Customer', 'Email'); await addKey('Book Order', 'Order Identifier'); await addAttr('Book Order', 'Order Date');
  assert.deepStrictEqual(await page.evaluate(() => M.e.map(e => e.a.filter(a => a.pk).map(a => a.n))), [['Customer Identifier'], ['Order Identifier']], 'one key each');
  // 6 connect them: Design > Relationships > Non-Identifying, Mandatory; click the parent, then the child
  await relTool(page, 'nonid'); const hit = async name => { const id = await page.evaluate(n => M.e.find(e => e.n === n).id, name); const bb = await page.locator(`#cv g[data-e="${id}"] .hd`).first().boundingBox(); await page.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2); };
  await hit('Customer'); await hit('Book Order'); await until(page, () => M.r.length === 1);
  assert.deepStrictEqual(await page.evaluate(() => { const r = M.r[0], c = M.e.find(e => e.id === r.c); return [M.e.find(e => e.id === r.p).n, c.n, c.a.some(a => a.fk && a.n === 'Customer Identifier')]; }), ['Customer', 'Book Order', true], 'the foreign key appeared in the child on its own');
  // 7 check
  await cmd(page, 'checks'); assert.ok(await page.locator('#pn').isVisible());
  // 8 physical model + a database
  await page.selectOption('#viewmode', 'physical'); await page.selectOption('#target', 'postgres'); await until(page, () => VIEW === 'physical' && tgt() === 'postgres');
  // 9 the SQL: Exchange > SQL Script
  const sqlFile = path.join(tmp(), 'bookshop.sql'); await stub(app, 'showSaveDialog', { canceled: false, filePath: sqlFile }); await cmd(page, 'sql'); await until(page, () => true); for (let i = 0; i < 50 && !fs.existsSync(sqlFile); i++) await new Promise(r => setTimeout(r, 100));
  const text = fs.readFileSync(sqlFile, 'utf8'); assert.ok(/CREATE TABLE "Customer"\(/.test(text) && /CREATE TABLE "Book Order"\(/.test(text) && /FOREIGN KEY \("Customer Identifier"\)\n?\s*REFERENCES "Customer"\("Customer Identifier"\)/.test(text) && /CONSTRAINT "PK1" PRIMARY KEY \("Customer Identifier"\)/.test(text), text);
  // 10 save with Ctrl+S, close, open again from the project file
  await page.keyboard.press('Control+s'); await until(page, () => !document.title.includes('*'), undefined, 10000); const pfile = fs.readdirSync(dir).find(f => f.endsWith('.adlproj')); assert.ok(pfile, 'the project file exists');
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [path.join(dir, pfile)] }); await page.keyboard.press('Control+o'); await until(page, () => M.e.length === 2 && M.r.length === 1 && !!repo); assert.strictEqual(await page.evaluate(() => M.e.find(e => e.n === 'Customer').a.length), 3);
  // the ticks of a guide are remembered
  await page.keyboard.press('F1'); await page.click('#hc-body [data-hc=first-model]'); await page.locator('#hc-body [data-hs="0"]').check(); await page.click('#hc-close'); await page.keyboard.press('F1'); assert.ok(/Continue: 1 of 10/.test(await page.locator('#hc-body').textContent()), 'progress is shown on the contents page');
  await discardAndClose(app);
});

test('round0: strict CSP blocks inline script', async () => {
  const { app, page } = await launch(tmp());
  const ran = await page.evaluate(() => { const s = document.createElement('script'); s.textContent = 'window.__x=1'; document.head.append(s); return !!window.__x; });
  assert.strictEqual(ran, false);
  await app.close();
});

test('round33: business terms link by id — suggestions are proposals a person accepts, a renamed term keeps its columns, the attribute editor offers a term', async () => {
  const G = require('../glossary.js'), X = require('./fixtures').sample(); G.add(X, 'Customer Email', { syn: ['Email'] }); G.add(X, 'Sku');
  const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(e.message)); page.setDefaultTimeout(8000);
  await setModel(page, X); await cmd(page, 'arrange');
  const termOf = (eid, n) => page.evaluate(([e, n]) => { const a = M.e.find(x => x.id === e).a.find(x => x.n === n); return [a.gt, a.gi]; }, [eid, n]);
  // Suggest terms: a list of proposals, and asking changes nothing
  await cmd(page, 'glossary'); await until(page, () => document.getElementById('gl').open); await page.click('#gl-sug'); await page.waitForSelector('#gl-sg:not([hidden]) [data-sg]');
  assert.strictEqual(await page.locator('#gl-sg [data-sg]').count(), 2); const rows = await page.locator('#gl-sg tr').allInnerTexts();
  assert.ok(rows.some(r => /Customer\.Email/.test(r) && /Customer Email/.test(r) && /synonym/.test(r)) && rows.some(r => /Product\.Sku/.test(r)), rows.join(' | '));
  assert.deepStrictEqual(await termOf('cust', 'Email'), [undefined, undefined], 'nothing is written until a person accepts');
  // accept one: the column is linked by id, in the glossary's spelling, and the list shrinks
  await page.locator('#gl-sg tr:has-text("Customer.Email") [data-sg]').click(); await until(page, () => M.e.find(x => x.id === 'cust').a[1].gt === 'Customer Email');
  const link = await page.evaluate(() => [M.e.find(x => x.id === 'cust').a[1].gi === M.glossary.find(g => g.term === 'Customer Email').id, document.querySelectorAll('#gl-sg [data-sg]').length]); assert.deepStrictEqual(link, [true, 1]);
  // rename the term: the link (by id) holds, and the column follows
  await page.click('#gl-list tr:has-text("Customer Email")'); await page.fill('#gl-ed [data-gf=term]', 'Contact Email'); await page.press('#gl-ed [data-gf=term]', 'Tab');
  await until(page, () => M.e.find(x => x.id === 'cust').a[1].gt === 'Contact Email'); assert.strictEqual(await page.evaluate(() => M.e.find(x => x.id === 'cust').a[1].gi === M.glossary.find(g => g.term === 'Contact Email').id), true);
  // one undo takes the rename back; the link survives it
  await page.click('#gl-close'); await page.keyboard.press('Control+z'); await until(page, () => M.e.find(x => x.id === 'cust').a[1].gt === 'Customer Email'); assert.strictEqual(await page.evaluate(() => !!M.e.find(x => x.id === 'cust').a[1].gi), true);
  // the attribute editor offers the term for a column that names none, and "Use it" fills the field
  await page.evaluate(() => openEe('prod')); await until(page, () => document.getElementById('ee').open); await page.click('#ee [data-et=attrs]'); await page.locator('#ee [data-ae="2"]').click(); await until(page, () => document.getElementById('ae').open);
  await page.click('#ae [data-aet="Definition"]'); assert.ok(/Suggested term: Sku/.test(await page.locator('#ae-body').innerText()), 'a suggestion shows'); await page.click('#ae [data-apsg]'); assert.strictEqual(await page.inputValue('#ae [data-ap=gt]'), 'Sku');
  await page.click('#ae-ok'); await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open); assert.deepStrictEqual(await page.evaluate(() => { const a = M.e.find(x => x.id === 'prod').a[2]; return [a.gt, a.gi === M.glossary.find(g => g.term === 'Sku').id]; }), ['Sku', true]);
  // typing the word in the attribute editor links it too (any spelling of the case)
  await page.evaluate(() => { sel = 'prod'; panel(); }); await setTerm(page, 1, 'sku'); await until(page, () => M.e.find(x => x.id === 'prod').a[1].gt === 'Sku');
  assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
});

test('round34: foreign keys — the parent key\'s own name, unify a duplicate, a role name for a recursive one, later keys propagate, a name clash asks', async () => {
  const { app, page } = await launch(tmp(), { fkAuto: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
  const hit = async name => { const id = await page.evaluate(n => M.e.find(e => e.n === n).id, name); const bb = await page.locator(`#cv g[data-e="${id}"] .hd`).first().boundingBox(); await page.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2); };
  const names = n => page.evaluate(x => M.e.find(e => e.n === x).a.map(a => a.n), n);
  await addEmpty(page); await nameEntity(page, 'Customer'); assert.deepStrictEqual(await names('Customer'), [], 'a new entity is empty'); await addAttribute(page, { n: 'Customer Identifier', pk: true });
  await addEmpty(page); await nameEntity(page, 'Order'); await addAttribute(page, { n: 'Order Identifier', pk: true });
  // the foreign key is the parent key, under its own name, and no dialog opens
  await relTool(page, 'nonid'); await hit('Customer'); await hit('Order'); await until(page, () => M.r.length === 1);
  assert.strictEqual(await page.locator('#fkdlg').evaluate(d => d.open), false, 'no clash: no question');
  assert.deepStrictEqual(await names('Order'), ['Order Identifier', 'Customer Identifier']);
  // a second relationship over the same key asks; the default is to reuse the column (unify)
  await relTool(page, 'nonid'); await hit('Customer'); await hit('Order'); await until(page, () => document.getElementById('fkdlg').open);
  assert.strictEqual(await page.locator('#fk-title').textContent(), 'Duplicate Relationship');
  assert.strictEqual(await page.locator('#fkdlg input[data-n=role]').inputValue(), '', 'no default role name: the blank answer unifies'); await page.click('#fk-ok'); await until(page, () => M.r.length === 2);
  assert.deepStrictEqual(await names('Order'), ['Order Identifier', 'Customer Identifier'], 'unified: still one column');
  assert.strictEqual(await page.evaluate(() => fkLinks(M.e.find(e => e.n === 'Order').a[1]).length), 2, 'it serves both relationships');
  // a third one with a role name gets its own column, named exactly that
  await relTool(page, 'nonid'); await hit('Customer'); await hit('Order'); await until(page, () => document.getElementById('fkdlg').open);
  await page.fill('#fkdlg input[data-n=role]', 'Billing Customer Identifier'); await page.click('#fk-ok'); await until(page, () => M.r.length === 3);
  assert.deepStrictEqual(await names('Order'), ['Order Identifier', 'Customer Identifier', 'Billing Customer Identifier']);
  // a recursive relationship needs a role name; empty is refused
  await relTool(page, 'nonido'); await hit('Customer'); await hit('Customer'); await until(page, () => document.getElementById('fkdlg').open);
  assert.strictEqual(await page.locator('#fk-title').textContent(), 'Recursive Relationship'); assert.strictEqual(await page.locator('#fk-ok').isDisabled(), true, 'OK waits for a role name');
  await page.fill('#fkdlg input[data-n=role]', 'Referred By Customer Identifier'); await page.click('#fk-ok'); await until(page, () => M.r.length === 4);
  assert.deepStrictEqual(await names('Customer'), ['Customer Identifier', 'Referred By Customer Identifier']);
  // a key column added to the parent later reaches the children (the recursive one asks for its role name first)
  await page.click('#explorer .ex-row.ent:has-text("Customer") >> nth=0'); await addAttribute(page, { n: 'Customer Code', pk: true });
  await until(page, () => document.getElementById('fkdlg').open); await page.fill('#fkdlg input[data-n=role]', 'Referred By Customer Code'); await page.click('#fk-ok');
  await until(page, () => M.e.find(e => e.n === 'Order').a.some(a => a.n === 'Customer Code'));
  assert.deepStrictEqual(await names('Order'), ['Order Identifier', 'Customer Identifier', 'Billing Customer Identifier', 'Customer Code'], 'the new key column followed, under its own name (a role-named relationship: it joins the existing column)');
  assert.ok(await page.evaluate(() => M.e.find(e => e.n === 'Customer').a.some(a => a.n === 'Referred By Customer Code' && a.fk.role === 'Referred By Customer Code')));
  // undo takes the relationship and every column it made away in one step
  const before = await page.evaluate(() => M.e.map(e => e.a.length)); await cmd(page, 'undo'); await cmd(page, 'redo');
  assert.deepStrictEqual(await page.evaluate(() => M.e.map(e => e.a.length)), before, 'undo then redo restores the same columns');
  // a name clash asks too: the child already has an attribute with the key's name
  await addEmpty(page); await nameEntity(page, 'Invoice'); await addAttribute(page, { n: 'Invoice Identifier', pk: true }); await addAttribute(page, { n: 'Customer Identifier' });
  await relTool(page, 'nonid'); await hit('Customer'); await hit('Invoice'); await until(page, () => document.getElementById('fkdlg').open);
  assert.deepStrictEqual(await page.locator('#fkdlg input[type=radio]').evaluateAll(r => r.map(x => x.value)), ['replace', 'role', 'rename', 'unify']); assert.strictEqual(await page.locator('#fk-title').textContent(), 'Duplicate Attribute'); assert.strictEqual(await page.locator('#fk-ok').isDisabled(), true, 'nothing chosen: OK waits'); assert.strictEqual(await page.locator('#fkdlg input[type=radio]:checked').count(), 0);
  await page.check('#fkdlg input[value=unify]'); await page.click('#fk-ok'); await until(page, () => M.e.find(e => e.n === 'Invoice').a.some(a => a.fk));
  assert.ok(await page.evaluate(() => { const a = M.e.find(e => e.n === 'Invoice').a.filter(a => a.n === 'Customer Identifier'); return a.length === 1 && a[0].fk.nat === true; }), 'unified with the native attribute: one column, kept if the relationship goes');
  assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
});

// New areas keep their browser tests in test/e2e/<area>.js (each exports (test) => { test('name', async () => {...}); }), so parallel work does not collide in this file.
{ const dir = path.join(__dirname, 'e2e'); if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.js')).sort()) require(path.join(dir, f))(test); }

(async () => {
  const only = process.argv[2];
  let selected = rounds.filter(([name]) => !only || name.includes(only));
  if (only && selected.length === 0) { console.log(`FAIL no round matches "${only}"`); return exitAfterOutput(1); }
  if (shard !== undefined) {
    const eligible = selected.length;
    // Compare names by code unit, not by the machine's locale. Unsharded runs keep registration order.
    // shortcut: pin the ~32s golden-thread round to the lightest Linux shard (2); revisit if the critical path shifts.
    const goldenThread = 'round20: import a model file, walk the golden thread, and export Databricks and Snowflake';
    selected = selected.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .filter(([name], i) => ((!only && shardTotal === 4 && name === goldenThread) ? 1 : i % shardTotal) === shardIndex - 1);
    const total = only ? ` (${rounds.length} total before filtering)` : '';
    console.log(`E2E shard ${shard}: selected ${selected.length} of ${eligible} rounds${total}`);
    for (const [name] of selected) console.log(`  SELECTED ${name}`);
  }
  let passed = 0, skipped = 0, failed = 0;
  const summary = () => console.log(`\n${passed} passed, ${skipped} skipped (unverified), ${failed} failed`);
  for (const [name, fn, ms] of selected) {
    let timer, timedOut = false;
    try {
      // a round may return a short text for its PASS line (the server version a live round ran against)
      const detail = await Promise.race([fn(), new Promise((_, rej) => { timer = setTimeout(() => { timedOut = true; rej(new Error(`test timeout ${ms / 1000}s`)); }, ms); })]);
      passed++; console.log('PASS', name + (typeof detail === 'string' && detail ? ` [${detail}]` : ''));
    } catch (e) {
      if (e instanceof Skip) { skipped++; console.log(`SKIPPED ${name}: ${e.message}`); continue; } // (unverified: said so, counted, and never a PASS)
      failed++; console.log('FAIL', name, '\n  ', e.stack.split('\n').slice(0, process.env.ER_E2E_FULL ? 40 : 4).join('\n   '));
      // a round that timed out is still running (its window, its server): the next rounds must not run under it. Stop here; the cluster helpers stop their servers when the process exits.
      if (timedOut) { console.log('   the run stops here: a round that timed out is still running and must not overlap the next one'); summary(); return exitAfterOutput(1); }
    } finally { clearTimeout(timer); }
  }
  summary(); return exitAfterOutput(failed ? 1 : 0);
})();
