// node test/win/launch-probe.js: attach to the packaged app on debugging port 9333, print its title and version, and fail if it exposes any AI Assistant.
// The app and this probe start from one shell with ARCHOS_AI_PREVIEW=1, so the packaged build is seen to ignore the variable.
const { chromium } = require('playwright-core'), assert = require('assert');
(async () => {
  assert.strictEqual(process.env.ARCHOS_AI_PREVIEW, '1', 'set ARCHOS_AI_PREVIEW=1 before starting the app and this probe');
  const b = await chromium.connectOverCDP('http://127.0.0.1:9333');
  const page = b.contexts()[0].pages()[0];
  await page.waitForLoadState('load');
  await page.waitForSelector('#about-v', { state: 'attached' });
  // Every ai call must be refused for having no handler; a call that answers, fails otherwise or waits on a dialog is a leak.
  const calls = await page.evaluate(() => Promise.all(Object.entries(api.ai).map(async ([name, fn]) => [name, await Promise.race([
    fn().then(() => 'answered', e => /No handler registered/.test(e.message) ? 'no handler' : e.message),
    new Promise(done => setTimeout(done, 3000, 'no reply')),
  ])])));
  assert.ok(calls.length, 'the page has ai calls to try');
  await page.waitForTimeout(2000); // the preview adds its scripts just after load
  await page.keyboard.press('F1');
  await page.locator('#help').waitFor();
  const shown = await page.evaluate(() => [...document.querySelectorAll('#ai-open, #ai-ask, #ai-chat, #ai-dlg, script[src^="ai-"]')].map(e => e.id || e.getAttribute('src')));
  const leaks = [...calls.filter(([, r]) => r !== 'no handler').map(c => c.join(': ')), ...shown];
  assert.deepStrictEqual(leaks, [], `AI Assistant exposed: ${leaks.join(', ')}`);
  console.log(`${await page.title()} | ${await page.locator('#about-v').textContent()} | no AI Assistant (${calls.length} ai calls refused, ARCHOS_AI_PREVIEW=1)`);
  process.exit(0);
})().catch(e => { console.log(e.message); process.exit(1); });
