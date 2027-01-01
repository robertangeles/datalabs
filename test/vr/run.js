'use strict';
// Offline visual regression against packaged Electron or the single-app demo. Run through runner.sh.
// Env: REPO, EXE, PROFILE=main|preview|demo, OUT, BASELINES, VR_HEAD (demo), SEED_DEFECT=1 (negative control).
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const gate = require('./gate');
const contract = require('./contract');
const { REPO, EXE, PROFILE, OUT, BASELINES, SEED_DEFECT } = process.env;
const sqlTimeoutProbe = process.env.VR_SQL_TIMEOUT_PROBE;
for (const [k, v] of Object.entries({ REPO, EXE, PROFILE, OUT, BASELINES })) assert.ok(v, `${k} is required`);
assert.ok(contract.PROFILES.includes(PROFILE), 'unknown profile');
const spec = contract.spec(PROFILE);
const demo = PROFILE === 'demo';
if (demo) assert.match(process.env.VR_HEAD, /^[0-9a-f]{40}$/);
const { chromium } = require(path.resolve(REPO, 'node_modules/playwright-core'));
const SIZES = contract.VIEWPORTS.map(v => v.split('x').map(Number));
const PORT = 45117; // fixed so the provider form renders identically; the run is inside its own network namespace

// Fake local provider (OpenAI chat shape), loopback only, synthetic answers.
async function fakeProvider() {
  const requests = [], queue = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      requests.push(Buffer.concat(chunks));
      const content = queue.shift() ?? 'Unscripted synthetic answer';
      if (content.status) { res.writeHead(content.status, { 'content-type': 'application/json' }); res.end('{"error":{"message":"synthetic failure"}}'); return; }
      const b = Buffer.from(JSON.stringify({ id: 'fake', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] }));
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': b.length }); res.end(b);
    });
  });
  await new Promise((r, j) => { server.on('error', j); server.listen(PORT, '127.0.0.1', r); });
  return { requests, script: c => queue.push(c), get count() { return requests.length; }, close: () => new Promise(r => { server.closeAllConnections(); server.close(r); }) };
}

const SQL = 'CREATE TABLE public.customer (id integer PRIMARY KEY, email varchar(120) NOT NULL);\nCREATE TABLE public.orders (id integer PRIMARY KEY, customer_id integer NOT NULL, total numeric(10,2));';
const PROPOSAL = JSON.stringify([{ op: 'addEntity', ref: 'x', n: 'invoice' }, { op: 'addAttr', e: 'x', ref: 'y', n: 'invoice_id', t: 'INTEGER', pk: true }]);

async function runSize(W, H, outRoot) {
  const tag = `${W}x${H}`, shots = path.join(outRoot, 'captures', PROFILE, tag);
  fs.mkdirSync(shots, { recursive: true });
  let profile = fs.mkdtempSync(path.join(process.env.TMPDIR, 'vr-'));
  const ran = {}, errors = [], requests = [];
  const fake = await fakeProvider();
  let app, browser, page;

  async function start() {
    const portFile = path.join(profile, 'DevToolsActivePort');
    fs.rmSync(portFile, { force: true }); // a relaunch must not read the previous port
    app = spawn('/bin/bash', [path.join(__dirname, 'electron.sh'), '--no-sandbox', '--ozone-platform=x11', '--force-device-scale-factor=1', '--force-color-profile=srgb', '--disable-gpu', '--font-render-hinting=none',
      // repeatable pixels: no partial repaint or parallel raster, which leave run-dependent anti-aliasing behind
      '--disable-partial-raster', '--num-raster-threads=1', '--disable-skia-runtime-opts', '--disable-threaded-animation', '--disable-checker-imaging', '--disable-lcd-antialiasing',
      '--remote-debugging-port=0', `--window-size=${W},${H}`, ...(demo ? ['-r', '/stub-dialogs.js', '/candidate'] : [])],
      { env: { ...process.env, ER_USER_DATA: profile, ...(demo && { ARCHOS_AI_PREVIEW: '1', ER_TEST_MSGBOX: '[1]', ER_TEST_VR_PREVIEW: '1' }) }, stdio: 'ignore' });
    app.on('error', e => errors.push(`launch: ${e.message}`)); // the missing port file below then fails the run
    for (let i = 0; i < 300 && !fs.existsSync(portFile); i++) await delay(100);
    const port = fs.readFileSync(portFile, { encoding: 'utf8', flag: fs.constants.O_NOFOLLOW }).split('\n')[0];
    assert.match(port, /^\d{1,5}$/);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const ctx = browser.contexts()[0];
    page = ctx.pages()[0] ?? await ctx.waitForEvent('page');
    page.setDefaultTimeout(8000);
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('request', r => { if (/^(https?|wss?):/i.test(r.url())) requests.push(r.url()); });
    await page.setViewportSize({ width: W, height: H });
    await page.waitForFunction(() => typeof hist !== 'undefined' && hist.length > 0);
  }
  async function stop() {
    await browser?.close().catch(() => {});
    if (app && app.exitCode === null) { const x = once(app, 'exit'); app.kill(); await Promise.race([x, delay(3000)]); if (app.exitCode === null) app.kill('SIGKILL'); }
  }

  // A shot is accepted only when two consecutive frames are byte-identical: unstable UI fails, it is not averaged away.
  async function shot(name) {
    await page.waitForFunction(() => { const t = document.getElementById('toast'); return !t || t.hidden; }, null, { timeout: 10000 });
    await page.evaluate(() => document.fonts.ready);
    if (SEED_DEFECT) await page.evaluate(() => {
      // negative control: a 3x3 magenta square. Put inside the top modal so it is not hidden behind the backdrop.
      const host = [...document.querySelectorAll('dialog[open]')].pop() ?? document.body;
      const d = document.createElement('div'); d.id = 'vr-seed';
      d.style.cssText = 'position:fixed;left:50%;top:50%;width:3px;height:3px;background:#f0f;z-index:2147483647;pointer-events:none';
      document.getElementById('vr-seed')?.remove(); host.append(d);
    });
    const take = () => page.screenshot({ animations: 'disabled', caret: 'hide' });
    let prev = await take();
    for (let i = 0; i < 20; i++) {
      await delay(250);
      const next = await take();
      if (next.equals(prev)) {
        fs.writeFileSync(path.join(shots, `${name}.png`), next);
        if (SEED_DEFECT) await page.evaluate(() => document.getElementById('vr-seed')?.remove());
        return;
      }
      prev = next;
    }
    throw new Error(`${name}: screen never stabilised`);
  }

  // present(): false means the feature is not in this build. It is recorded as ABSENT and judged against coverage.json.
  async function scenario(id, fn, present) {
    if (demo && present === hasPaste && !(await hasPaste())) return;
    try {
      if (present && !(await present())) { ran[id] = { status: 'ABSENT', detail: 'feature not in this build' }; return; }
      await fn(); ran[id] = { status: 'PASS' };
    } catch (e) {
      ran[id] = { status: 'FAIL', detail: e.message.slice(0, 600) };
      if (e.shot) fs.writeFileSync(path.join(shots, `FAIL-${id}.png`), e.shot);
      else await page.screenshot({ path: path.join(shots, `FAIL-${id}.png`) }).catch(() => {});
      for (let i = 0; i < 4; i++) await page.keyboard.press('Escape').catch(() => {});
    } finally { console.log(tag, id, ran[id].status, ran[id].detail ?? ''); }
  }

  // A second app instance on its own empty profile: the result cannot depend on what earlier scenarios left behind.
  const isolated = async fn => {
    const main = { app, browser, page, profile };
    app = browser = page = undefined;
    profile = fs.mkdtempSync(path.join(process.env.TMPDIR, 'vr-'));
    try { await start(); await fn(); } catch (e) { e.shot = await page?.screenshot().catch(() => undefined); throw e; }
    finally { await stop(); fs.rmSync(profile, { recursive: true, force: true }); ({ app, browser, page, profile } = main); }
  };
  const pasteDialog = () => page.getByRole('dialog', { name: 'Paste SQL to model' });
  const openPaste = async () => {
    if (await pasteDialog().isVisible()) return;
    await tab('Home'); await page.getByRole('tabpanel').getByRole('button', { name: 'Import', exact: true }).click();
    await page.getByRole('menuitem', { name: /Paste SQL/ }).click(); await pasteDialog().waitFor();
  };
  const readSql = async sql => { await openPaste(); await pasteDialog().getByRole('textbox', { name: 'SQL' }).fill(sql); await pasteDialog().getByRole('button', { name: 'Read', exact: true }).click(); };
  const escapeDialogs = async () => { for (let i = 0; i < 2 && (await page.locator('dialog[open]').count()); i++) await page.keyboard.press('Escape'); };
  const acceptImport = async () => {
    await review().getByRole('button', { name: /^Accept all/ }).click();
    const confirm = page.locator('#ai-review dialog[open]');
    if (await confirm.count()) await confirm.getByRole('button', { name: /Accept/ }).click();
    await page.waitForFunction(() => M.e.length === 2);
  };
  const counts = () => page.evaluate(() => [M.e.length, M.e.reduce((n, e) => n + e.a.length, 0)]);
  // Undo and Redo are pressed wherever the last interaction left focus, as a presenter would. Never refocus first.
  const redo = async () => { await page.keyboard.press('Control+y'); await delay(400); };
  const layout = async () => {
    await tab('Arrange');
    await page.getByRole('button', { name: /^Layout/ }).filter({ visible: true }).first().click();
    await page.getByRole('menuitem', { name: /Hierarchical/ }).first().click();
    await delay(800); await tab('Home');
  };
  const relate = async () => {
    await page.mouse.click(...(await at('customer')));
    await page.locator('#ctxbar button:has-text("Relate")').click();
    await page.mouse.click(...(await at('orders')));
    await delay(500);
    if (await page.locator('#fkdlg').isVisible()) { // Duplicate Attribute: keep both under a role name
      await page.locator('#fkdlg input[value=role]').check();
      await page.locator('#fkdlg input[data-n=role]').fill('customer_ref');
      await page.locator('#fk-ok').click();
      await delay(800);
    }
  };
  const park = () => page.mouse.move(W - 2, Math.round(H / 2));
  const snap = () => page.evaluate(() => [snap(), hi]);
  const names = () => page.evaluate(() => M.e.map(e => e.n).sort());
  const opts = () => page.evaluate(() => api.optionsGet());
  const tab = n => page.getByRole('tab', { name: n, exact: true }).click();
  // preload always exposes api.ai; the Assistant exists only where main registered its handlers.
  const hasAI = () => page.evaluate(() => !!api.ai && api.ai.status().then(() => true, e => !/No handler registered/.test(e.message)));
  const hasPaste = async () => { await tab('Home'); return (await page.getByRole('tabpanel').getByRole('button', { name: 'Import', exact: true }).count()) > 0; };
  const launcher = () => page.locator('#ai-open');
  const chat = () => page.locator('#ai-chat');
  const button = name => chat().getByRole('button', { name, exact: true });
  const captured = () => JSON.parse(fs.readFileSync(path.join(profile, 'vr-ai-preview.json'), { encoding: 'utf8', flag: fs.constants.O_NOFOLLOW }));
  const review = () => page.locator('#ai-review[open]');
  const preview = async q => { await chat().getByLabel('Question').fill(q); await button('Send').click(); };
  const card = () => chat().getByRole('heading', { name: 'Check before sending', exact: true });
  // Change only the model name when this scope would otherwise send with one press.
  const ask = async (q, recheck = false) => {
    if (recheck) {
      const model = chat().getByLabel('Model name');
      await require('../helpers').chooseLocal(chat(), await model.inputValue() === 'fixture-model' ? 'fixture-model-review' : 'fixture-model');
    }
    await preview(q); await card().waitFor();
  };
  const send = () => button('Send').click();
  const openPanel = async () => {
    if (!await chat().isVisible()) { await page.keyboard.press('F1'); await page.click('#ai-ask'); await chat().waitFor(); }
  };
  // Real keyboard discovery: Tab (then Shift+Tab) from the selected ribbon tab until the control has focus.
  const tabTo = async loc => {
    await page.locator('#rtabs [aria-selected=true]').focus();
    for (const key of ['Tab', 'Shift+Tab']) for (let i = 0; i < 60; i++) {
      await page.keyboard.press(key);
      if (await loc.evaluate(e => e === document.activeElement)) return;
    }
    throw new Error('control is not reachable with the keyboard');
  };
  const closePreview = () => button('Cancel').click();
  const at = async n => { const b = await page.locator('svg').getByText(n, { exact: true }).first().boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const undo = async () => { await page.keyboard.press('Control+z'); await delay(400); };

  try {
    await start();
    if (sqlTimeoutProbe) {
      await scenario('paste-sql-timeout', async () => {
        const { SLOW_SQL } = require('./sql-timeout-fixture');
        const marker = path.join(profile, 'sql-parse-started');
        await readSql(SQL); await review().waitFor(); await acceptImport();
        assert.deepEqual(await names(), ['customer', 'orders']);
        const before = await snap();
        assert.ok(Buffer.byteLength(SLOW_SQL) < 5_000_000);
        const idle = await opts(); // Warm the real renderer-to-main IPC before measuring it.
        const submitted = performance.now();
        await readSql(SLOW_SQL);
        const startedWaiting = performance.now();
        while (!fs.existsSync(marker) && performance.now() - startedWaiting < 4000) await delay(10);
        assert.ok(fs.existsSync(marker), 'slow SQL did not enter the instrumented parser');
        const { thread, at } = JSON.parse(fs.readFileSync(marker, 'utf8'));
        const start = performance.now();
        const reply = await opts();
        const ms = performance.now() - start;
        assert.ok(ms < 250, `main-process ping took ${ms.toFixed(1)} ms (limit 250 ms)`);
        assert.ok(thread > 0, 'the parse began on the main thread');
        // The real watchdog is 1s parser budget + 5s grace; stay comfortably inside it.
        assert.ok(Date.now() - at < 4000, 'ping did not complete during the slow parse');
        assert.deepEqual(reply, idle);
        console.log(tag, `options:get ping ${ms.toFixed(1)} ms during ${Buffer.byteLength(SLOW_SQL)}-byte parse on worker ${thread}`);

        const message = 'The SQL text is too large or too complex to read within the time limit.';
        await pasteDialog().getByText(message, { exact: true }).waitFor();
        const elapsed = performance.now() - submitted;
        assert.ok(elapsed >= 5000, 'timeout arrived before the watchdog grace period');
        assert.equal(await review().count(), 0, 'timed-out input opened a review');
        assert.deepEqual(await snap(), before, 'timeout changed the model or its undo position');
        console.log(tag, `Watchdog after ${Math.round(elapsed)} ms: ${message} Two-table model and undo position unchanged.`);

        await readSql('CREATE TABLE public.retry_table (id integer PRIMARY KEY);'); // Same dialog and instance.
        await review().getByRole('rowheader', { name: 'public.retry_table', exact: true }).waitFor();
        assert.deepEqual(await snap(), before, 'retry changed the model before Accept');
        console.log(tag, 'Valid retry opened public.retry_table review in the same instance; model unchanged.');
      });
      return ran;
    }
    await scenario('launch', async () => {
      assert.equal(await page.evaluate(() => M.e.length), 0);
      assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight]), [W, H]);
      await park(); await shot('01-launch');
    });
    await scenario('exchange-import-menu', async () => {
      await tab('Exchange');
      await page.getByRole('tabpanel').getByRole('button', { name: /^Import File/ }).click();
      await page.getByRole('menuitem').first().waitFor();
      await shot('02-exchange-import-menu');
      await page.keyboard.press('Escape'); await tab('Home'); await park();
    });
    await scenario('home-import', async () => {
      const paste = () => page.getByRole('dialog', { name: 'Paste SQL to model' });
      const open = async () => {
        await tab('Home'); await page.getByRole('tabpanel').getByRole('button', { name: 'Import', exact: true }).click();
        const item = page.getByRole('menuitem', { name: /Paste SQL/ }); await item.waitFor(); return item;
      };
      const before = await snap();
      // Keyboard only: discover Import, open Paste SQL, cancel with Escape.
      await tab('Home');
      await tabTo(page.getByRole('tabpanel').getByRole('button', { name: 'Import', exact: true }));
      await page.keyboard.press('Enter');
      await page.getByRole('menuitem', { name: /Paste SQL/ }).waitFor();
      await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
      await paste().waitFor({ timeout: 3000 });
      await page.keyboard.press('Escape'); await paste().waitFor({ state: 'hidden' });
      assert.deepEqual(await snap(), before, 'cancelling the import changed the model');
      const item = await open(); await shot('03-home-import-menu'); await item.click();
      const read = async () => { await paste().getByRole('textbox', { name: 'SQL' }).fill(SQL); await paste().getByRole('button', { name: 'Read', exact: true }).click(); await review().waitFor(); };
      await read(); await shot('04-import-review');
      await review().getByRole('button', { name: 'Reject', exact: true }).click(); await review().waitFor({ state: 'detached' });
      assert.deepEqual(await snap(), before, 'rejecting the import changed the model');
      await page.keyboard.press('Escape');
      await (await open()).click(); await read();
      await review().getByRole('button', { name: /^Accept all/ }).click();
      await page.waitForFunction(() => M.e.length === 2);
      assert.deepEqual(await names(), ['customer', 'orders']);
      await park(); await shot('05-imported');
      await undo(); assert.equal(await page.evaluate(() => M.e.length), 0, 'one Undo did not remove the import');
      await redo(); assert.deepEqual(await names(), ['customer', 'orders'], 'Redo did not restore the import');
      assert.deepEqual(await counts(), [2, 5], 'Redo did not restore the attributes');
    }, hasPaste);
    await scenario('table-layout', async () => {
      // Builds without Home Import get the same synthetic tables seeded directly (the layout itself is driven through the UI).
      await page.evaluate(() => {
        if (M.e.length) return;
        const col = (id, n, t, pk) => ({ id, n, t, ...(pk && { pk: true }), nn: true });
        M.e.push({ id: 'vr_c', n: 'customer', x: 0, y: 0, a: [col('vr_c1', 'id', 'INTEGER', true), col('vr_c2', 'email', 'VARCHAR(120)')] },
          { id: 'vr_o', n: 'orders', x: 0, y: 0, a: [col('vr_o1', 'id', 'INTEGER', true), col('vr_o2', 'customer_id', 'INTEGER'), col('vr_o3', 'total', 'NUMERIC(10,2)')] });
        commit();
      });
      await tab('Arrange');
      await page.getByRole('button', { name: /^Layout/ }).filter({ visible: true }).first().click();
      await page.getByRole('menuitem', { name: /Hierarchical/ }).first().click();
      await delay(800); await tab('Home'); await park();
      assert.deepEqual(await counts(), [2, 5], 'tables, attributes');
      for (const t of ['customer', 'orders', 'email', 'customer_id', 'total']) {
        const loc = page.locator('svg').getByText(t, { exact: true }).first();
        const b = await loc.boundingBox();
        assert.ok(b && b.x >= 0 && b.y >= 0 && b.x + b.width <= W && b.y + b.height <= H, `${t} off screen`);
        const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.textContent, [b.x + b.width / 2, b.y + b.height / 2]);
        assert.equal(hit, t, `${t} is covered`);
      }
      await shot('06-table-layout');
    });
    await scenario('canvas-drag-zoom-undo', async () => {
      const state = () => page.evaluate(() => ({ pos: M.e.map(e => [e.n, e.x, e.y]), view: { ...V } }));
      const start_ = await state();
      const b = await page.locator('svg').getByText('customer', { exact: true }).first().boundingBox();
      const x = b.x + b.width / 2, y = b.y + b.height / 2;
      await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 200, y, { steps: 8 }); await page.mouse.up();
      assert.notDeepEqual((await state()).pos, start_.pos, 'drag did not move the table');
      await page.mouse.wheel(0, -200); await delay(300);
      assert.notEqual((await state()).view.s, start_.view.s, 'wheel did not zoom');
      await park(); await shot('06b-drag-zoom');
      await undo();
      assert.deepEqual((await state()).pos, start_.pos, 'Undo did not restore the dragged table');
      await page.mouse.move(x, y); await page.mouse.wheel(0, 200); await delay(300); // zoom back through real input so the status bar follows
      assert.ok(Math.abs((await state()).view.s - start_.view.s) < 0.001, 'zoom out did not restore the scale');
    });
    await scenario('help', async () => {
      const before = await opts();
      const query = (await hasPaste()) ? 'paste sql' : 'layout'; // the demo searches "paste sql"; builds without it have no such article
      await page.keyboard.press('F1');
      const search = page.getByRole('searchbox', { name: 'Search the help' });
      await search.fill('zzqx-nothing'); await delay(300);
      assert.doesNotMatch(await page.locator('#hc-body').innerText(), new RegExp(query, 'i'), 'a search with no hit still lists the article');
      await search.fill(query); await delay(400);
      const article = query === 'paste sql' ? 'Paste SQL from Home' : 'Diagram layout';
      await page.locator('#hc-body').getByRole('button', { name: new RegExp(`^${article}`) }).click();
      assert.equal(await page.locator('#hc-body h3').first().innerText(), article, 'wrong article opened');
      await shot('07-help');
      await page.getByRole('button', { name: 'Close the Help Centre' }).click();
      assert.deepEqual(await opts(), before);
    });
    await scenario('assistant-discovery', async () => {
      const before = await opts();
      assert.equal(before['ai.on'], false, 'AI is not off by default');
      assert.deepEqual(await page.evaluate(() => api.ai.preview({})), { error: 'off' });
      await page.keyboard.press('F1'); await launcher().waitFor();
      await launcher().press('Enter');
      await page.locator('#ai-dlg').waitFor();
      await park(); await shot('08-assistant-setup-entry');
      await page.keyboard.press('Escape'); await page.locator('#ai-dlg').waitFor({ state: 'hidden' });
      assert.deepEqual(await opts(), before, 'Escape changed settings');
    }, hasAI);
    await scenario('provider-setup-cancel', async () => {
      const d = page.locator('#ai-dlg');
      const press = name => d.getByRole('button', { name, exact: true }).click();
      const before = await opts();
      if (!await launcher().isVisible()) await page.keyboard.press('F1');
      await launcher().click(); await press('Local');
      await park(); await shot('09-disclosure');
      await press('Cancel'); assert.deepEqual(await opts(), before, 'cancel changed settings');
      await press('Local'); await press('Continue');
      await d.getByText('No local model found', { exact: true }).waitFor();
      await d.getByText('Advanced', { exact: true }).click();
      const port = d.getByLabel('Local port');
      for (const value of ['', '70000']) {
        await port.fill(value); await press('Save port');
        await d.getByText('Enter a port from 1 to 65535.').waitFor();
        assert.equal((await opts())['ai.localPort'], 0);
      }
      await port.fill(String(PORT)); await press('Save port'); await d.getByText('Local port saved.').waitFor();
      await press('Save model'); await d.getByText(/enter a valid model name/).waitFor();
      await d.getByLabel('Local model name').fill('fixture-model'); await press('Save model');
      await d.getByText('Local model saved.').waitFor();
      await park(); await shot('10-provider-saved');
      assert.equal(fake.count, 0, 'setup sent a question');
      await press('Close');
      if (await launcher().isVisible()) await page.keyboard.press('Escape');
    }, hasAI);
    await scenario('ask-preview', async () => {
      await openPanel();
      const before = await snap();
      await ask('Change something');
      assert.equal(captured().mode, 'ask');
      await button('Cancel').click();
      fake.script('Alpha synthetic answer');
      await ask('Describe the model');
      assert.equal(captured().mode, 'ask');
      const { body } = captured();
      assert.match(body, /customer/);
      assert.equal(fake.count, 0, 'sent before confirmation');
      await park(); await shot('11-ask-preview');
      await send(); await chat().getByText('Alpha synthetic answer', { exact: true }).waitFor();
      assert.equal(fake.count, 1); assert.deepEqual(await snap(), before);
      assert.ok(fake.requests[0].equals(Buffer.from(body)), 'preview differs from wire bytes');
      await park(); await shot('12-ask-answer');
    }, hasAI);
    const propose = async () => {
      await openPanel();
      fake.script(PROPOSAL);
      await ask('Add an invoice entity', true); assert.equal(captured().mode, 'propose'); await send();
      await review().waitFor();
    };
    await scenario('proposal-reject', async () => {
      const before = await snap();
      await propose();
      const text = await review().innerText();
      assert.match(text, /invoice_id[\s\S]*type: INTEGER/); assert.match(text, /primary key: true/);
      assert.match(text, /AI-generated, unverified/);
      await park(); await shot('13-proposal-review');
      await review().getByRole('button', { name: 'Reject', exact: true }).click(); await review().waitFor({ state: 'detached' });
      assert.deepEqual(await snap(), before, 'reject changed the model');
    }, hasAI);
    await scenario('proposal-accept-undo', async () => {
      const before = await page.evaluate(() => snap());
      await propose();
      await review().getByRole('button', { name: /^Accept all/ }).click();
      await page.waitForFunction(() => M.e.length === 3);
      assert.deepEqual(await names(), ['customer', 'invoice', 'orders']);
      await park(); await shot('14-proposal-accepted');
      // The chat textarea owns Ctrl+Z. Click the model's Undo, not text undo.
      await page.locator('#qat').getByRole('button', { name: 'Undo' }).click();
      await page.waitForFunction(() => M.e.length === 2);
      // By design the object-number counters (seq) never go down on Undo; everything else must be identical.
      const { seq: was, ...old } = JSON.parse(before), { seq: now, ...undone } = JSON.parse(await page.evaluate(() => snap()));
      assert.deepEqual(undone, old, 'one Undo did not restore the model');
      for (const k of Object.keys(was)) assert.ok(now[k] >= was[k], `counter ${k} went backwards`);
      await park(); await shot('15-proposal-undone');
    }, hasAI);
    await scenario('exclusions', async () => {
      // Fixture for every exclusion class; the panel must refuse a question that names an excluded object.
      const cases = [['confidential', { cls: 'confidential' }], ['restricted', { cls: 'restricted' }], ['pii', { pii: true }], ['law', { law: ['GDPR'] }], ['session', null]];
      await page.evaluate(cs => {
        for (const [i, [k, sec]] of cs.entries()) M.e.push({ id: `vr_${k}`, n: `ZzVr_${k}_tbl`, x: 700, y: 60 + i * 90, a: [{ id: `vr_${k}_c`, n: `zzvr_${k}_col`, t: 'INTEGER' }], ...(sec && { sec }) });
        commit();
      }, cases);
      await openPanel();
      const n = fake.count;
      await preview('Explain ZzVr_restricted_tbl');
      await chat().getByRole('status').filter({ hasText: /excluded object/ }).waitFor();
      assert.equal(await card().count(), 0); assert.equal(fake.count, n);
      await park(); await shot('16-excluded-name-refused');
      // Classified objects must be absent from the preview and the provider request.
      // The session object carries no classification and no session exclusion is set here, so it is the positive control.
      const hidden = /ZzVr_(confidential|restricted|pii|law)_tbl|zzvr_(confidential|restricted|pii|law)_col/;
      fake.script('Exclusion synthetic answer');
      await ask('Describe the model', true);
      const { body } = captured();
      assert.match(body, /customer/); assert.match(body, /ZzVr_session_tbl/, 'positive control: fixture objects not in scope');
      assert.doesNotMatch(body, hidden, 'classified object in the panel preview');
      await send(); await chat().getByText('Exclusion synthetic answer', { exact: true }).waitFor();
      assert.equal(fake.count, n + 1);
      assert.ok(fake.requests.at(-1).equals(Buffer.from(body)), 'panel preview differs from wire bytes');
      assert.doesNotMatch(fake.requests.at(-1).toString(), hidden, 'classified object on the wire');
    }, hasAI);
    await scenario('history-reset', async () => {
      await openPanel();
      fake.script('Kept synthetic turn');
      await ask('Describe the customer', true); await send();
      await chat().getByText('Kept synthetic turn', { exact: true }).waitFor();
      await ask('What is next?', true);
      assert.match(captured().body, /Kept synthetic turn/, 'positive control: earlier turn not replayed');
      await closePreview();
      // Temporarily classify orders, then widen again. A refused preview must still drop history.
      await page.evaluate(() => { M.e.find(e => e.n === 'orders').sec = { cls: 'restricted' }; commit(); });
      await preview('Explain orders');
      await chat().getByRole('status').filter({ hasText: /excluded object/ }).waitFor();
      await undo();
      await ask('Describe the model');
      assert.match(captured().body, /orders/);
      assert.doesNotMatch(captured().body, /Kept synthetic turn/, 'dropped turns came back after widening');
      assert.match(await chat().innerText(), /Conversation restarted/, 'no restart notice');
      await closePreview();
    }, hasAI);
    await scenario('provider-error-retry', async () => {
      await openPanel();
      const n = fake.count;
      fake.script({ status: 500 }); fake.script('Recovered synthetic answer');
      await ask('Describe the model', true); await send();
      await chat().getByText(/Server error/).waitFor();
      assert.equal(fake.count, n + 1);
      await preview('Describe the model');
      await chat().getByText('Recovered synthetic answer', { exact: true }).waitFor();
      assert.equal(fake.count, n + 2);
    }, hasAI);
    await scenario('resource-limit', async () => {
      await openPanel();
      const n = fake.count;
      await preview('Describe ' + 'q'.repeat(3_000_000));
      await chat().getByRole('status').filter({ hasText: /limit|too long/i }).waitFor();
      assert.equal(fake.count, n); assert.equal(await card().count(), 0);
      await ask('Describe the model', true); await closePreview();
    }, hasAI);
    await scenario('hostile-proposal', async () => {
      await openPanel();
      const before = await snap();
      for (const bad of ['bad\u202Ename', 'n'.repeat(1_000_000)]) {
        const c = fake.count;
        fake.script(JSON.stringify([{ op: 'addEntity', ref: 'x', n: bad }]));
        await ask(`Add entity case ${c}`, true); await send();
        for (let i = 0; i < 50 && fake.count === c; i++) await delay(100);
        assert.equal(fake.count, c + 1, 'the hostile proposal was never requested');
        await delay(1500);
        assert.equal(await review().count(), 0, 'review opened for a hostile proposal');
        assert.deepEqual(await snap(), before);
      }
    }, hasAI);
    await scenario('audit-failure', async () => {
      await openPanel();
      const log = path.join(profile, 'ai-audit.jsonl'), n = fake.count;
      // Never follow candidate-controlled links into the driver's filesystem.
      const fd = fs.openSync(log, fs.constants.O_NOFOLLOW);
      try {
        fs.fchmodSync(fd, 0o400);
        await ask('Explain the model', true); await send();
        await chat().getByText(/Not sent. The AI log cannot be written/).last().waitFor();
        assert.equal(fake.count, n, 'sent without an audit record');
      } finally { fs.fchmodSync(fd, 0o600); fs.closeSync(fd); }
      fake.script('After audit restore');
      await ask('Describe the model', true); await send();
      await chat().getByText('After audit restore', { exact: true }).waitFor();
    }, hasAI);
    await scenario('local-unreachable', async () => {
      await openPanel();
      const spare = http.createServer();
      await new Promise(r => spare.listen(0, '127.0.0.1', r));
      const port = spare.address().port;
      await new Promise(r => spare.close(r));
      await page.evaluate(p => api.ai.port(p), port);
      try {
        await ask('Describe the model'); await send();
        await chat().getByText(/Provider is unreachable/i).last().waitFor();
      } finally { await page.evaluate(p => api.ai.port(p), PORT); }
    }, hasAI);
    await scenario('exclusion-controls', async () => {
      for (const k of ['confidential', 'restricted', 'pii', 'law', 'session']) {
        const c0 = fake.count; fake.script(`Synthetic safe ${k}`);
        const r = await page.evaluate(async k => {
          const docId = curDoc.id;
          const q = (extra = {}) => api.ai.preview({ docId, model: rootOf(M), question: 'Describe the model', provider: 'local', modelName: 'fixture-model', mode: 'ask', ...extra });
          const override = { overrideIds: [`vr_${k}`, `vr_${k}_c`], excludeLaw: false };
          const baseline = await q();
          if (k === 'session') await api.ai.exclusions(docId, 'vr_session');
          const control = await q(), forced = await q(override);
          const sent = await api.ai.send(docId, forced.previewId);
          const propose = await q({ ...override, mode: 'propose', namespace: 'logical' });
          return { baseline, control, forced, sent, propose };
        }, k);
        const canary = new RegExp(`ZzVr_${k}_tbl|zzvr_${k}_col`);
        for (const x of ['baseline', 'control', 'forced', 'propose']) assert.ok(r[x].previewId, `${k} ${x}: ${r[x].error}`);
        for (const x of ['control', 'forced', 'propose']) assert.match(r[x].body, /customer/, `${k} ${x}: positive control missing`);
        // The session exclusion is the only thing hiding the session canary, so it must be there without it.
        if (k === 'session') assert.match(r.baseline.body, canary, 'session canary absent without the session exclusion');
        else assert.doesNotMatch(r.baseline.body, canary, `${k}: classified object in the default preview`);
        for (const x of ['control', 'forced', 'propose']) assert.doesNotMatch(r[x].body, canary, `${k} ${x}: excluded object in preview`);
        assert.equal(r.forced.body, r.control.body, `${k}: override changed the preview`);
        assert.equal(r.forced.exception, undefined, `${k}: override accepted`);
        assert.equal(r.sent.answer, `Synthetic safe ${k}`, JSON.stringify(r.sent));
        assert.equal(fake.count, c0 + 1);
        assert.ok(fake.requests.at(-1).equals(Buffer.from(r.forced.body)), `${k}: wire differs from preview`);
      }
    }, hasAI);
    await scenario('import-error-recovery', () => isolated(async () => {
      const before = await snap();
      for (const bad of ['', 'this is not sql at all', 'CREATE TABLE broken (']) {
        await openPaste();
        const read = pasteDialog().getByRole('button', { name: 'Read', exact: true });
        await pasteDialog().getByRole('textbox', { name: 'SQL' }).fill(bad);
        if (await read.isEnabled()) await read.click();
        await delay(500);
        assert.deepEqual(await snap(), before, `model edited on ${JSON.stringify(bad)}`);
        // Refused for the right reason: a parser message, not the stale-model guard.
        assert.doesNotMatch(await pasteDialog().innerText(), /Model changed/, `${JSON.stringify(bad)} was refused as stale, not as bad SQL`);
        if (bad) assert.ok(await pasteDialog().locator('#paste-sql-error').textContent(), `no message for ${JSON.stringify(bad)}`);
        await escapeDialogs();
      }

      const expectReview = async () => {
        await review().getByRole('rowheader', { name: 'public.customer', exact: true }).waitFor();
        assert.deepEqual(await snap(), before, 'model edited before Accept');
      };
      await readSql(SQL); await expectReview();
      await review().getByRole('button', { name: 'Reject', exact: true }).click();
      await review().waitFor({ state: 'detached' });
      assert.deepEqual(await snap(), before, 'rejecting the import changed the model');

      // Valid DDL under a comment: 5 MB in JS code units but one byte over in UTF-8.
      const prefix = '-- é', suffix = '\n' + SQL, bytes = 5_000_001;
      const oversized = prefix + 'x'.repeat(bytes - Buffer.byteLength(prefix + suffix)) + suffix;
      assert.equal(Buffer.byteLength(oversized), bytes);
      await readSql(oversized);
      const message = 'SQL text is larger than 5 MB.';
      await pasteDialog().getByText(message, { exact: true }).waitFor();
      assert.equal(await review().count(), 0, 'oversized input opened a model review');
      assert.deepEqual(await snap(), before, 'oversized input changed the model');

      await readSql(SQL); await expectReview(); // recover in the same Paste SQL dialog
      console.log(tag, 'Paste SQL: public.customer reviewed and rejected unchanged;', `${bytes} bytes refused (${message}); valid retry opened review unchanged.`);
      await acceptImport();
      assert.deepEqual(await names(), ['customer', 'orders']);
      assert.deepEqual(await counts(), [2, 5]);
    }), hasPaste);
    await scenario('canvas-relate-redo', async () => {
      if (await chat().isVisible()) await button('Collapse').click();
      await layout(); await page.keyboard.press('Escape');
      const count = () => page.evaluate(() => M.r.length);
      const rels = await count();
      await relate();
      assert.equal(await count(), rels + 1, 'no relationship created');
      await page.keyboard.press('Escape'); await undo();
      assert.equal(await count(), rels, 'Undo kept the relationship');
      await redo();
      assert.equal(await count(), rels + 1, 'Redo did not restore the relationship');
      await undo();
      assert.equal(await count(), rels);
    });
    // Its own app instance, so no earlier or later edit can mask or cause the result.
    await scenario('relate-undo-paste-sql', () => isolated(async () => {
      const beta = 'CREATE TABLE public.beta (id integer PRIMARY KEY);';
      await readSql(SQL); await review().waitFor(); await acceptImport();
      await layout(); await page.keyboard.press('Escape');
      await readSql(beta); await review().waitFor({ timeout: 4000 }); // positive control: Read works before the relationship
      await review().getByRole('button', { name: 'Reject', exact: true }).click(); await review().waitFor({ state: 'detached' });
      await escapeDialogs();
      await relate();
      assert.equal(await page.evaluate(() => M.r.length), 1, 'no relationship created');
      await page.keyboard.press('Escape'); await undo();
      assert.equal(await page.evaluate(() => M.r.length), 0, 'Undo kept the relationship');
      await readSql(beta);
      const opened = await review().waitFor({ timeout: 4000 }).then(() => true, () => false);
      assert.ok(opened, `Paste SQL Read refused after Undo of a relationship: ${(await pasteDialog().innerText()).replace(/\s+/g, ' ')}`);
    }), hasPaste);
    // The old rehearsal's one history chain (demo.js:144,176-185): import, layout, Undo, layout, relate,
    // then Undo relate, layout and import, then Redo. Own app instance, so the chain starts from an empty history.
    await scenario('undo-chain', () => isolated(async () => {
      const pos = () => page.evaluate(() => M.e.map(e => [e.n, e.x, e.y]));
      const rels = () => page.evaluate(() => M.r.length);
      const focus = () => page.evaluate(() => { const a = document.activeElement; return `${a.tagName}${a.id ? `#${a.id}` : ''}`; });
      const press = async (key, what) => { console.log(tag, 'NOTE undo-chain', key, what, 'from', await focus()); await page.keyboard.press(key); await delay(400); };
      const arrange = async name => {
        await page.getByRole('tab', { name: 'Arrange' }).click();
        await page.getByRole('button', { name: /^Layout/ }).filter({ visible: true }).first().click();
        await page.getByRole('menuitem', { name }).first().click();
        await delay(900);
      };
      await readSql(SQL); await review().waitFor(); await acceptImport();
      const imported = await pos();
      await arrange(/Hierarchical/);
      assert.notDeepEqual(await pos(), imported, 'layout did not move the tables');
      await press('Control+z', '(layout)');
      assert.deepEqual(await pos(), imported, 'Ctrl+Z did not undo the layout');
      await tab('Home'); await page.keyboard.press('Escape');
      await arrange(/Orthogonal|Hierarchical/);
      const arranged = await pos();
      assert.notDeepEqual(arranged, imported, 'second layout did not move the tables');
      await tab('Home'); await page.keyboard.press('Escape');
      const n = await rels();
      await relate();
      assert.equal(await rels(), n + 1, 'no relationship created');
      await page.keyboard.press('Escape'); await press('Control+z', '(relate)');
      assert.equal(await rels(), n, 'Ctrl+Z did not undo the relationship');
      assert.deepEqual(await pos(), arranged, 'undoing the relationship moved the tables');
      await press('Control+z', '(layout again)');
      assert.deepEqual(await pos(), imported, 'Ctrl+Z did not undo the second layout');
      assert.deepEqual(await names(), ['customer', 'orders']);
      await press('Control+z', '(import)');
      assert.equal(await page.evaluate(() => M.e.length), 0, 'Ctrl+Z did not undo the import');
      await press('Control+y', '(import)');
      assert.deepEqual(await counts(), [2, 5], 'Ctrl+Y did not redo the import');
      assert.deepEqual(await pos(), imported);
      const b = await page.locator('svg').getByText('customer', { exact: true }).first().boundingBox();
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down();
      await page.mouse.move(b.x + b.width / 2 + 90, b.y + b.height / 2 + 120, { steps: 8 }); await page.mouse.up();
      assert.notDeepEqual(await pos(), imported, 'drag after Redo did not move the table');
    }), hasPaste);
    await scenario('ribbon-clipping', async () => {
      await tab('Home');
      if (await hasAI()) await openPanel();
      const clipped = await page.locator('#rtop button:visible').evaluateAll(bs => bs.filter(b => { const r = b.getBoundingClientRect(); return r.right > innerWidth || r.left < 0; }).map(b => b.textContent.trim()));
      assert.deepEqual(clipped, []);
    });
    await scenario('relaunch-persistence', async () => {
      const want = await opts();
      await delay(2000);
      // A normal close with stubbed native dialogs would explicitly discard the unsaved document.
      if (demo) { const exited = once(app, 'exit'); app.kill('SIGKILL'); await exited; }
      await stop();
      // Unsaved work makes the next start ask with a native dialog (not drivable over CDP): check the record, then remove it.
      const rec = fs.readdirSync(profile).filter(f => /^recovery-.*\.json$/.test(f));
      assert.ok(rec.length >= 1, 'no recovery file for unsaved work');
      rec.forEach(f => fs.rmSync(path.join(profile, f)));
      await start();
      assert.deepEqual(await opts(), want, 'settings did not persist');
      // The coverage map, not the running build, decides whether the Assistant button must be back after relaunch.
      if (spec.find(s => s.id === 'assistant-discovery')[PROFILE] === 'required') await launcher().waitFor({ state: 'attached' });
      else assert.equal(await hasAI(), false, 'STALE MAP: Assistant present but declared absent');
      await page.keyboard.press('F1'); await page.getByRole('searchbox', { name: 'Search the help' }).waitFor();
      await page.getByRole('button', { name: 'Close the Help Centre' }).click();
    });
    await scenario('no-errors-no-network', async () => { assert.deepEqual(errors, []); assert.deepEqual(requests, []); });
  } finally {
    await stop(); await fake.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
  return ran;
}

(async () => {
  if (sqlTimeoutProbe) {
    assert.equal(PROFILE, 'preview');
    for (const [w, h] of SIZES) {
      const ran = await runSize(w, h, OUT);
      if (ran['paste-sql-timeout'].status !== 'PASS') process.exitCode = 1;
    }
    console.log('Paste SQL timeout probe:', process.exitCode ? 'FAIL' : 'PASS', '(not a visual baseline verdict)');
    return;
  }
  const osr = fs.readFileSync('/etc/os-release', 'utf8');
  const environment = {
    os: ['ID', 'VERSION_ID', 'BUILD_ID'].map(k => osr.match(new RegExp(`^${k}=(.*)$`, 'm'))?.[1] ?? '').join(' '),
    arch: process.arch,
    fonts: gate.sha(execFileSync('fc-list', ['--format', '%{file}\n']).toString().split('\n').sort().join('\n')),
    electron: require(path.resolve(REPO, 'node_modules/electron/package.json')).version,
  };
  // Captures left by an earlier run would count as this run's evidence.
  assert.ok(!fs.existsSync(path.join(OUT, 'captures', PROFILE)) && !fs.existsSync(path.join(OUT, `results-${PROFILE}.json`)), `OUT already holds a ${PROFILE} run; use a fresh directory`);
  const sizes = [];
  for (const [W, H] of SIZES) {
    const tag = `${W}x${H}`;
    let ran = {};
    try { ran = await runSize(W, H, OUT); } catch (e) { console.log(tag, 'RUN FAILED', e.message); }
    const cov = gate.coverage(spec, PROFILE, ran);
    const vis = gate.visual(spec, PROFILE, path.join(OUT, 'captures', PROFILE, tag), path.join(BASELINES, PROFILE, tag), environment, path.join(OUT, 'diffs', PROFILE, tag));
    sizes.push({ size: tag, coverage: cov, visual: vis });
  }
  const code = gate.exitCode(sizes, PROFILE);
  for (const e of gate.contractErrors(sizes, PROFILE).slice(0, 20)) console.log('CONTRACT', e);
  const verdict = gate.VERDICTS[code];
  fs.writeFileSync(path.join(OUT, `results-${PROFILE}.json`), JSON.stringify({ profile: PROFILE, head: demo ? process.env.VR_HEAD : undefined, verdict, exit: code, seededDefect: !!SEED_DEFECT, environment, sizes, notAutomated: require('./not-automated.json') }, null, 1));
  console.log('NOT AUTOMATED (not covered by this verdict):', require('./not-automated.json').map(g => `${g.id}: ${g.gap}`).join('; '));
  for (const s of sizes) {
    const count = (list, st) => list.filter(x => x.status === st).length;
    console.log(s.size, 'scenarios', ['PASS', 'ABSENT', 'FAIL'].map(k => `${k}=${count(s.coverage, k)}`).join(' '),
      '| shots', ['MATCH', 'MISMATCH', 'NO_BASELINE', 'NOT_CAPTURED', 'UNDECLARED', 'BASELINE_TAMPERED', 'INVALID_CAPTURE'].map(k => `${k}=${count(s.visual.shots, k)}`).join(' '), '| approved', s.visual.approved);
    for (const x of s.coverage) if (x.status !== 'PASS') console.log('  ', x.status, x.id, x.detail ?? '');
  }
  console.log('VERDICT', verdict, 'exit', code);
  process.exitCode = code;
})().catch(e => { console.error(e); process.exit(1); });
