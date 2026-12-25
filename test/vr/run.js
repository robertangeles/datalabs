'use strict';
// Offline visual regression + demo rehearsal against the PACKAGED Electron app. Run through ci.sh (network namespace, clean env).
// Env: REPO (checkout with playwright-core), EXE, PROFILE=main|preview, OUT, BASELINES, SEED_DEFECT=1 (negative control).
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
// eslint-disable-next-line no-unused-vars -- Temporary in D: no entry/scenarios; remove in E when full runner is restored.
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
// eslint-disable-next-line no-unused-vars -- Temporary in D: no entry/scenarios; remove in E when full runner is restored.
const gate = require('./gate');
// eslint-disable-next-line no-unused-vars -- Temporary in D: no entry/scenarios; remove in E when full runner is restored.
const spec = require('./coverage.json');
const contract = require('./contract');
const { REPO, EXE, PROFILE, OUT, BASELINES, SEED_DEFECT } = process.env;
for (const [k, v] of Object.entries({ REPO, EXE, PROFILE, OUT, BASELINES })) assert.ok(v, `${k} is required`);
assert.ok(['main', 'preview'].includes(PROFILE), 'PROFILE must be main or preview');
const { chromium } = require(path.resolve(REPO, 'node_modules/playwright-core'));
// eslint-disable-next-line no-unused-vars -- Temporary in D: no entry/scenarios; remove in E when full runner is restored.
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
// eslint-disable-next-line no-unused-vars -- Temporary in D: no entry/scenarios; remove in E when full runner is restored.
const PROPOSAL = JSON.stringify([{ op: 'addEntity', ref: 'x', n: 'invoice' }, { op: 'addAttr', e: 'x', ref: 'y', n: 'invoice_id', t: 'INTEGER', pk: true }]);

// eslint-disable-next-line no-unused-vars -- Temporary in D: no entry/scenarios; remove in E when full runner is restored.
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
    const fd = fs.openSync(path.join(shots, 'app.log'), 'a');
    app = spawn(EXE, ['--no-sandbox', '--ozone-platform=x11', '--force-device-scale-factor=1', '--force-color-profile=srgb', '--disable-gpu', '--font-render-hinting=none',
      // repeatable pixels: no partial repaint or parallel raster, which leave run-dependent anti-aliasing behind
      '--disable-partial-raster', '--num-raster-threads=1', '--disable-skia-runtime-opts', '--disable-threaded-animation', '--disable-checker-imaging', '--disable-lcd-antialiasing',
      '--remote-debugging-port=0', `--window-size=${W},${H}`],
      { env: { ...process.env, ER_USER_DATA: profile }, stdio: ['ignore', fd, fd] });
    fs.closeSync(fd);
    app.on('error', e => errors.push(`launch: ${e.message}`)); // the missing port file below then fails the run
    for (let i = 0; i < 300 && !fs.existsSync(portFile); i++) await delay(100);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${fs.readFileSync(portFile, 'utf8').split('\n')[0]}`);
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
  // eslint-disable-next-line no-unused-vars -- Temporary in D: no entry/scenarios; remove in E when full runner is restored.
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
  // eslint-disable-next-line no-unused-vars -- Temporary in D: no entry/scenarios; remove in E when full runner is restored.
  const readSql = async sql => { await openPaste(); await pasteDialog().getByRole('textbox', { name: 'SQL' }).fill(sql); await pasteDialog().getByRole('button', { name: 'Read', exact: true }).click(); };
  // eslint-disable-next-line no-unused-vars -- Temporary in D: no entry/scenarios; remove in E when full runner is restored.
  const escapeDialogs = async () => { for (let i = 0; i < 2 && (await page.locator('dialog[open]').count()); i++) await page.keyboard.press('Escape'); };
  // eslint-disable-next-line no-unused-vars -- Temporary in D: no entry/scenarios; remove in E when full runner is restored.
  const acceptImport = async () => {
    await review().getByRole('button', { name: /^Accept all/ }).click();
    const confirm = page.locator('#ai-review dialog[open]');
    if (await confirm.count()) await confirm.getByRole('button', { name: /Accept/ }).click();
    await page.waitForFunction(() => M.e.length === 2);
  };
  const counts = () => page.evaluate(() => [M.e.length, M.e.reduce((n, e) => n + e.a.length, 0)]);
  // Undo and Redo are pressed wherever the last interaction left focus, as a presenter would. Never refocus first.
  const redo = async () => { await page.keyboard.press('Control+y'); await delay(400); };
  // eslint-disable-next-line no-unused-vars -- Temporary in D: no entry/scenarios; remove in E when full runner is restored.
  const layout = async () => {
    await tab('Arrange');
    await page.getByRole('button', { name: /^Layout/ }).filter({ visible: true }).first().click();
    await page.getByRole('menuitem', { name: /Hierarchical/ }).first().click();
    await delay(800); await tab('Home');
  };
  // eslint-disable-next-line no-unused-vars -- Temporary in D: no entry/scenarios; remove in E when full runner is restored.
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
  const hasAI = () => page.evaluate(() => !!api.ai);
  const hasPaste = async () => { await tab('Home'); return (await page.getByRole('tabpanel').getByRole('button', { name: 'Import', exact: true }).count()) > 0; };
  const launcher = () => page.getByRole('button', { name: 'AI Assistant', exact: true });
  const el = id => page.locator(`#ai-${id}`);
  const review = () => page.locator('#ai-review[open]');
  // eslint-disable-next-line no-unused-vars -- Temporary in D: no entry/scenarios; remove in E when full runner is restored.
  const ask = async q => { await el('question').fill(q); await el('see').click(); await page.waitForFunction(() => !$('ai-confirm').disabled || $('ai-preview-error')?.textContent); };
  // eslint-disable-next-line no-unused-vars -- Temporary in D: no entry/scenarios; remove in E when full runner is restored.
  const send = async () => {
    await el('confirm').click(); await delay(300);
    const t = el('provider-terms');
    if (await t.isVisible()) { await t.getByRole('checkbox').check(); await t.getByRole('button', { name: 'Acknowledge and send' }).click(); }
  };
  const openPanel = async () => { if (!(await el('question').isVisible())) await launcher().click(); await el('question').waitFor(); };
  // Real keyboard discovery: Tab (then Shift+Tab) from the selected ribbon tab until the control has focus.
  const tabTo = async loc => {
    await page.locator('#rtabs [aria-selected=true]').focus();
    for (const key of ['Tab', 'Shift+Tab']) for (let i = 0; i < 60; i++) {
      await page.keyboard.press(key);
      if (await loc.evaluate(e => e === document.activeElement)) return;
    }
    throw new Error('control is not reachable with the keyboard');
  };
  // eslint-disable-next-line no-unused-vars -- Temporary in D: no entry/scenarios; remove in E when full runner is restored.
  const closePreview = async () => { if (await el('back').isVisible()) await el('back').click(); };
  // eslint-disable-next-line no-unused-vars -- Temporary in D: no entry/scenarios; remove in E when full runner is restored.
  const askMode = async () => { await openPanel(); await el('mode').press('Home'); assert.equal(await el('mode').inputValue(), 'ask'); };
  const at = async n => { const b = await page.locator('svg').getByText(n, { exact: true }).first().boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const undo = async () => { await page.keyboard.press('Control+z'); await delay(400); };

  try {
    await start();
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
      const box = await launcher().boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= W && box.y >= 0, 'Assistant button clipped');
      assert.equal((await opts())['ai.on'], false, 'AI is not off by default');
      assert.deepEqual(await page.evaluate(() => api.ai.preview({})), { error: 'off' });
      const before = await opts();
      const setup = page.getByRole('button', { name: 'Set up provider', exact: true });
      await tabTo(launcher()); await page.keyboard.press('Enter');
      await setup.waitFor();
      await park(); await shot('08-assistant-setup-entry');
      await page.keyboard.press('Escape'); await setup.waitFor({ state: 'hidden' });
      assert.deepEqual(await opts(), before, 'Escape changed settings');
    }, hasAI);
    await scenario('provider-setup-cancel', async () => {
      const setup = () => page.getByRole('button', { name: 'Set up provider', exact: true });
      const d = page.getByRole('dialog', { name: 'Turn on AI Assistant', exact: true });
      if (!(await setup().isVisible())) await launcher().click();
      const before = await opts();
      await setup().click();
      assert.ok(await d.getByRole('button', { name: 'Turn on', exact: true }).isDisabled(), 'Turn on enabled before consent');
      await park(); await shot('09-disclosure');
      // F1 over the disclosure (known minor: Help opens behind it). Escape must get back out without changing settings.
      await page.keyboard.press('F1'); await delay(400);
      const help = page.getByRole('searchbox', { name: 'Search the help' });
      console.log(tag, 'NOTE F1 on disclosure: help visible =', await help.isVisible());
      if (await help.isVisible()) await page.keyboard.press('Escape');
      if (await d.isVisible()) await page.keyboard.press('Escape');
      await d.waitFor({ state: 'hidden' });
      // Options is modal above the Help Centre, so it has to close first.
      if (await page.locator('#opt-cancel').isVisible()) await page.locator('#opt-cancel').click();
      const closeHelp = page.getByRole('button', { name: 'Close the Help Centre' });
      if (await closeHelp.isVisible()) await closeHelp.click();
      assert.deepEqual(await opts(), before, 'F1 and Escape on the disclosure changed settings');
      // and the Cancel button path
      if (!(await setup().isVisible())) await launcher().click();
      await setup().click();
      await d.getByRole('button', { name: 'Cancel', exact: true }).click(); await d.waitFor({ state: 'hidden' });
      if (await page.locator('#opt-cancel').isVisible()) await page.locator('#opt-cancel').click();
      assert.deepEqual(await opts(), before, 'cancel changed settings');
      if (!(await setup().isVisible())) await launcher().click();
      await setup().click();
      await d.getByRole('checkbox').check(); await d.getByRole('button', { name: 'Turn on', exact: true }).click();
      const form = page.getByRole('group', { name: 'Provider setup' });
      await form.getByRole('button', { name: 'Use a local model' }).click();
      for (const [m, port] of [['', String(PORT)], ['fixture-model', '']]) {
        await form.getByLabel('Local model').fill(m); await form.getByLabel('Local port').fill(port);
        await form.getByRole('button', { name: 'Save provider' }).click(); await delay(300);
        assert.doesNotMatch(await form.innerText(), /Settings saved/, `saved with model "${m}" port "${port}"`);
      }
      await form.getByLabel('Local model').fill('fixture-model');
      await form.getByLabel('Local port').fill('70000');
      await form.getByRole('button', { name: 'Save provider' }).click(); await delay(300);
      assert.notEqual((await opts())['ai.localPort'], 70000, 'invalid port stored');
      await form.getByLabel('Local port').fill(String(PORT));
      await form.getByRole('button', { name: 'Save provider' }).click();
      await form.getByText(/Settings saved.*Connection not checked/).waitFor();
      await park(); await shot('10-provider-saved');
      assert.equal(fake.count, 0, 'setup contacted the provider');
      await page.locator('#opt-cancel').click();
    }, hasAI);
  } finally {
    await stop(); await fake.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
  return ran;
}
