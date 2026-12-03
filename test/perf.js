// run: xvfb-run -a node test/perf.js   (measures full-redraw cost on a big model)
const { _electron } = require('playwright-core');
const path = require('path');
(async () => {
  const { WAYLAND_DISPLAY, ...env } = process.env; // see helpers.js: a test window must never reach the Wayland compositor
  const app = await _electron.launch({ args: ['--ozone-platform=x11', path.join(__dirname, '..')], env: { ...env, ER_USER_DATA: require('fs').mkdtempSync('/tmp/er-') } });
  const page = await app.firstWindow();
  await page.waitForLoadState();
  const out = await page.evaluate(() => {
    const N = 300; M = { e: [], r: [] };
    for (let i = 0; i < N; i++) M.e.push({ id: 'e' + i, n: 'T' + i, x: (i % 20) * 200, y: Math.floor(i / 20) * 160, a: Array.from({ length: 8 }, (_, j) => ({ id: 'a' + i + '_' + j, n: 'col' + j, t: 'INTEGER', pk: j === 0 })) });
    for (let i = 1; i < N; i++) addRel(M, 'e' + (i - 1), 'e' + i);
    const t0 = performance.now(); for (let k = 0; k < 10; k++) draw(); const full = (performance.now() - t0) / 10;
    return { entities: M.e.length, rels: M.r.length, nodes: cv.querySelectorAll('*').length, fullRedrawMs: +full.toFixed(1) };
  });
  console.log(JSON.stringify(out));
  await app.close();
})();
