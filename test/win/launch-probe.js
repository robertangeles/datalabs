// node test/win/launch-probe.js: attach to a freshly installed app (Linux or Windows) on debugging port 9333, print its title and version, and
// fail unless the AI Assistant is there but off and the MCP server is absent. Start the app and this probe with ARCHOS_AI_PREVIEW=1: the build must ignore it.
const { chromium } = require('playwright-core'), assert = require('assert');
(async () => {
  assert.strictEqual(process.env.ARCHOS_AI_PREVIEW, '1', 'set ARCHOS_AI_PREVIEW=1 before starting the app and this probe');
  const b = await chromium.connectOverCDP('http://127.0.0.1:9333');
  const page = b.contexts()[0].pages()[0];
  await page.waitForLoadState('load');
  await page.waitForSelector('#about-v', { state: 'attached' });
  await page.waitForSelector('#ai-open', { state: 'attached' }); // the assistant's scripts arrive just after load
  assert.strictEqual(await page.evaluate(async () => (await api.optionsGet())['ai.on']), false, 'the assistant starts off');
  // While off, document and port calls answer "off"; the MCP calls have no handler at all.
  const calls = await page.evaluate(() => Promise.all(['preview', 'send', 'claim', 'port', 'mcp', 'mcpPropose', 'mcpShared'].map(name =>
    api.ai[name]({}).then(r => r?.error ?? 'answered', e => /No handler registered/.test(e.message) ? 'no handler' : e.message))));
  assert.deepStrictEqual(calls, ['off', 'off', 'off', 'off', 'no handler', 'no handler', 'no handler']);
  await page.keyboard.press('F1');
  await page.locator('#help').waitFor();
  assert.strictEqual(await page.locator('[data-cmd=mcp], [data-cmd=mcpShared]').count(), 0, 'no MCP Server button');
  assert.ok(await page.evaluate(() => !JSON.stringify(HELP.A).includes('MCP server')), 'Help does not offer the MCP server');
  console.log(`${await page.title()} | ${await page.locator('#about-v').textContent()} | AI Assistant off, no MCP Server`);
  process.exit(0);
})().catch(e => { console.log(e.message); process.exit(1); });
