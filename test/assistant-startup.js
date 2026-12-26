// E19 diagnostic. Run with bash test/assistant-startup.sh, not the timed CI suite.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { _electron } = require('playwright-core');
const git = require('../git');
const { toFiles } = require('../repo');
const { bigModel } = require('./bigmodel');

const root = path.resolve(__dirname, '..');
const pairs = 8;
const median = values => {
  const sorted = [...values].sort((a, b) => a - b), mid = sorted.length / 2;
  return (sorted[Math.floor(mid)] + sorted[Math.ceil(mid) - 1]) / 2;
};
const ms = value => value.toFixed(1);
const stats = values => `${ms(median(values))} ms median [${ms(Math.min(...values))}, ${ms(Math.max(...values))}]`;

async function launch(work, project, preview) {
  const home = fs.mkdtempSync(path.join(work, 'p-'));
  const env = { ...process.env, HOME: home, ER_USER_DATA: home };
  if (preview) env.ARCHOS_AI_PREVIEW = '1';
  else delete env.ARCHOS_AI_PREVIEW;
  const start = performance.now();
  const app = await _electron.launch({ args: ['--ozone-platform=x11', root, project], env, timeout: 15000 });
  try {
    const page = await app.firstWindow({ timeout: 15000 });
    await page.waitForLoadState('load', { timeout: 15000 });
    await page.evaluate(({ dir, preview }) => new Promise((resolve, reject) => {
      const deadline = performance.now() + 10000;
      const frame = () => {
        if (repo?.dir === dir && M.e.length === 90 && document.querySelector('#cv [data-e]') &&
            (!preview || document.querySelector('#review-dlg'))) requestAnimationFrame(() => resolve());
        else if (performance.now() >= deadline) reject(new Error('E19 model or preview renderer not ready'));
        else requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    }), { dir: path.dirname(project), preview });
    const elapsed = performance.now() - start;
    const observed = await page.evaluate(async () => ({
      setup: !!document.querySelector('#ai-open'), review: !!document.querySelector('#review-dlg'),
      active: (await api.optionsGet())['ai.on'] === true, entities: M.e.length, relationships: M.r.length,
    }));
    assert.deepEqual(observed, { setup: preview, review: preview, active: false, entities: 90, relationships: 510 });
    assert.equal(fs.existsSync(path.join(home, 'ai-audit.salt')), preview, 'preview main handlers must match the requested mode');
    return elapsed;
  } finally { await app.close(); }
}

async function run() {
  assert.deepEqual(Object.keys(os.networkInterfaces()), ['lo'], 'use bash test/assistant-startup.sh for an offline run');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'e19-'));
  try {
    const dir = path.join(work, 'model');
    fs.mkdirSync(dir);
    await git.init(dir);
    const model = bigModel();
    assert.equal(model.e.length, 90);
    const files = toFiles(model);
    git.writeWorktree(dir, files);
    const project = path.join(dir, 'model.adlproj');
    fs.writeFileSync(project, JSON.stringify({ kind: 'project', format: 1 }));
    const sha = createHash('sha256');
    for (const [name, text] of [...files].sort(([a], [b]) => a.localeCompare(b))) sha.update(JSON.stringify([name, text]));
    console.log(`E19 ${new Date().toISOString()} | ${os.type()} ${os.release()} ${os.arch()} | ${os.cpus()[0].model} | load ${os.loadavg().map(ms).join('/')}`);
    console.log(`Git ${execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()} | Node ${process.version} | Electron ${require('electron/package.json').version}`);
    console.log(`Fixture: test/bigmodel.js, ${model.e.length} entities, ${model.r.length} relationships, project data SHA-256 ${sha.digest('hex')}`);
    console.log('Both: same source, fixture, private Xvfb and loopback-only network; new profile per launch; ai.on=false; no provider.');
    console.log('Baseline: ARCHOS_AI_PREVIEW unset. Offline preview: ARCHOS_AI_PREVIEW=1 (main and renderer loaded).');
    console.log('Metric: launch call to project drawn and (preview only) injected UI ready; includes Playwright observation.');
    await launch(work, project, false);
    await launch(work, project, true);
    console.log('One untimed warmup per mode; filesystem cache not flushed.');
    const baseline = [], preview = [], deltas = [];
    for (let i = 0; i < pairs; i++) {
      const order = i % 2 ? [true, false] : [false, true];
      const timings = {};
      for (const mode of order) timings[mode] = await launch(work, project, mode);
      baseline.push(timings[false]); preview.push(timings[true]);
      deltas.push(timings[true] - timings[false]);
      console.log(`Pair ${i + 1} (${order[0] ? 'preview first' : 'baseline first'}): baseline ${ms(baseline[i])} ms; preview ${ms(preview[i])} ms; delta ${ms(deltas[i])} ms`);
    }
    for (const [name, text] of files) assert.equal(fs.readFileSync(path.join(dir, name), 'utf8'), text, `project bytes changed: ${name}`);
    console.log(`Baseline: ${stats(baseline)}; offline preview: ${stats(preview)}; paired delta (preview minus baseline): ${stats(deltas)}`);
    const delta = median(deltas), position = delta < 25 ? 'below' : delta > 71 ? 'above' : 'within';
    console.log(`E19 observed median paired delta ${ms(delta)} ms is ${position} the plan's 25–71 ms estimate (comparison only, not a CI threshold).`);
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
