// Prints what the Windows runner's display gives the app: the numbers behind the size-dependent e2e failures.
const { _electron } = require('playwright-core'), path = require('path'), os = require('os'), fs = require('fs');
(async () => {
  const app = await _electron.launch({ args: [path.join(__dirname, '..', '..'), '--disable-gpu'], env: { ...process.env, ER_USER_DATA: fs.mkdtempSync(path.join(os.tmpdir(), 'er-')) } });
  const page = await app.firstWindow(); await page.waitForLoadState('load');
  console.log('screen', JSON.stringify(await app.evaluate(({ screen }) => screen.getAllDisplays().map(d => ({ size: d.size, work: d.workAreaSize, scale: d.scaleFactor })))));
  console.log('window before', JSON.stringify(await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; return { bounds: w.getBounds(), content: w.getContentBounds() }; })));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 1000));
  console.log('window after setSize(1280,1000)', JSON.stringify(await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; return { bounds: w.getBounds(), content: w.getContentBounds() }; })));
  console.log('page', JSON.stringify(await page.evaluate(() => ({ inner: [innerWidth, innerHeight], dpr: devicePixelRatio, tabs: [...document.querySelectorAll('#rtabs [data-tab]')].map(t => t.dataset.tab), on: document.querySelector('#bar .rp.on')?.dataset?.tab || document.querySelector('#bar .rp.on')?.id }))));
  await app.close();
})().catch(e => { console.error(e); process.exit(1); });
