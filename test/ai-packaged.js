// Linux E20: run with test/ai-packaged.sh after building the disposable package.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { test } = require('node:test');
const { _electron, chromium } = require('playwright-core');
const { stub, tmp, trackAiPreviews, until } = require('./helpers');
const { createProvider, answer } = require('./ai-fakes/provider');

const packaged = path.resolve(__dirname, '../dist/linux-unpacked');
const archive = path.join(packaged, 'resources/app.asar');
const previewFlag = { ...process.env, ARCHOS_AI_PREVIEW: '1' };
const x11 = '--ozone-platform=x11';
const missingFile = /(?:Cannot find (?:module|package)|MODULE_NOT_FOUND|ERR_FILE_NOT_FOUND)/i;

assert.deepEqual(Object.keys(os.networkInterfaces()), ['lo'], 'run in the private loopback namespace');
assert.ok(process.env.DISPLAY && !process.env.WAYLAND_DISPLAY, 'run on the private X display');

function watch(child, t) {
  let stderr = '';
  child.stderr?.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const exited = once(child, 'close');
  t.after(async () => {
    child.kill('SIGKILL');
    await exited;
    assert.doesNotMatch(stderr, missingFile);
  });
  return () => stderr;
}

async function pageReady(page, t) {
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', message => { if (missingFile.test(message.text())) errors.push(message.text()); });
  t.after(() => assert.deepEqual(errors, []));
  page.setDefaultTimeout(8000);
  await until(page, () => document.title.includes('–'));
  assert.ok(new URL(page.url()).pathname.endsWith('/resources/app.asar/index.html'), page.url());
}

test('E20 off: the packaged binary ignores the preview flag on a fresh profile', { timeout: 25000 }, async t => {
  const profile = tmp(), fake = await createProvider();
  t.after(() => fake.close());
  const child = spawn(path.join(packaged, 'archos-datalabs'), [x11, '--remote-debugging-port=0', `--user-data-dir=${profile}`], {
    env: { ...previewFlag, ER_USER_DATA: profile }, stdio: ['ignore', 'ignore', 'pipe'],
  });
  const stderr = watch(child, t);
  const endpoint = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`No packaged DevTools endpoint: ${stderr()}`)), 8000);
    child.once('close', code => { clearTimeout(timer); reject(new Error(`Packaged app exited (${code}): ${stderr()}`)); });
    child.once('error', err => { clearTimeout(timer); reject(err); });
    child.stderr.on('data', () => {
      const url = stderr().match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/\S+)/)?.[1];
      if (url) { clearTimeout(timer); resolve(url); }
    });
  });
  const browser = await chromium.connectOverCDP(endpoint, { timeout: 8000 });
  t.after(() => browser.close());
  const context = browser.contexts()[0];
  const page = context.pages()[0] || await context.waitForEvent('page', { timeout: 8000 });
  await pageReady(page, t);
  await page.keyboard.press('F1');
  await page.locator('#help').waitFor();
  assert.equal(await page.evaluate(() => api.ai.beginSend()), undefined);
  const channels = await page.evaluate(() => Promise.all(Object.entries(api.ai).filter(([name]) => name !== 'beginSend' && !name.startsWith('on')).map(([name, fn]) => {
    const deadline = new Promise(resolve => setTimeout(resolve, 2000, 'timed out'));
    return Promise.race([fn().then(() => 'answered', e => e.message), deadline]).then(result => [name, result]);
  })));
  assert.ok(channels.length, 'AI bridge must be present for the refusal test');
  for (const [name, result] of channels) assert.match(result, /No handler registered/, `${name}: ${result}`);
  assert.equal(await page.locator('#ai-open, #ai-ask, #ai-chat, #ai-dlg, script[src^="ai-"]').count(), 0);
  assert.equal(fake.connections.length, 0);
  assert.equal(fs.existsSync(path.join(profile, 'ai-audit.jsonl')), false);
  console.log(`Packaged binary: no Assistant UI; ${channels.length} AI calls refused; 0 fake connections.`);
});

test('E20 preview: the packaged ASAR sends only approved bytes and shows the offline answer', { timeout: 30000 }, async t => {
  const profile = tmp(), fake = await createProvider();
  t.after(() => fake.close());
  const question = 'What tables are in this model?', reply = 'The fixture contains SyntheticOrders.';
  fake.script(answer(reply));
  fs.writeFileSync(path.join(profile, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
  // The release binary must stay off. Stock Electron's existing preview path runs the unchanged ASAR, not the source tree.
  const app = await _electron.launch({ executablePath: require('electron'), args: [x11, archive],
    env: { ...previewFlag, ER_USER_DATA: profile }, timeout: 8000 });
  t.after(() => app.close());
  watch(app.process(), t);
  const payload = await app.evaluate(({ app }) => ({ path: app.getAppPath(), packaged: app.isPackaged,
    worker: process.getBuiltinModule('node:fs').existsSync(`${app.getAppPath()}/ai-worker.js`) }));
  assert.deepEqual(payload, { path: archive, packaged: false, worker: true }, 'packaged preview must contain ai-worker.js');
  const page = await app.firstWindow({ timeout: 8000 });
  await pageReady(page, t);
  await stub(app, 'showMessageBox', { response: 1 });
  const capture = await trackAiPreviews(app);
  assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
  assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
  await page.evaluate(() => M.e.push({ id: 'orders', n: 'SyntheticOrders', a: [], x: 0, y: 0 }));
  await page.keyboard.press('F1');
  await page.click('#ai-ask');
  const dialog = page.locator('#ai-chat');
  const button = name => dialog.getByRole('button', { name, exact: true });
  const card = dialog.getByRole('heading', { name: 'Check before sending' });
  await require('./helpers').chooseLocal(dialog, 'synthetic-model');
  await button('Send').click();
  await dialog.getByText('Type a question first.', { exact: true }).waitFor();
  await dialog.getByLabel('Question').fill(question);
  await button('Send').click();
  await card.waitFor();
  const shown = (await capture()).result.body;
  assert.ok(shown.includes(question) && shown.includes('SyntheticOrders'));
  await button('Cancel').click();
  await card.waitFor({ state: 'hidden' });
  assert.equal(fake.connections.length, 0, 'no connection for empty, previewed, or cancelled requests');
  await button('Send').click();
  await card.waitFor();
  const approved = (await capture()).result.body;
  assert.equal(approved, shown);
  assert.equal(fake.connections.length, 0, 'no connection before approval');
  await button('Send').click();
  await dialog.getByText(reply, { exact: true }).waitFor();
  await dialog.getByText('Assistant · synthetic-model', { exact: true }).waitFor();
  assert.deepEqual(fake.requests.map(r => r.body), [Buffer.from(approved)]);
  const audit = fs.readFileSync(path.join(profile, 'ai-audit.jsonl'), 'utf8').trim().split('\n').map(row => JSON.parse(row));
  assert.deepEqual(audit.filter(row => row.event === 'send' || row.event === 'answer').map(row => row.event), ['send', 'answer']);
  console.log(`Private ASAR preview: worker present; exactly one request matches all ${Buffer.byteLength(approved)} preview bytes; answer and source visible.`);
});
