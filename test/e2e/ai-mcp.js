// MCP server switch in the real app, with the real stdio command: shown only while AI is on, each client asked for, socket gone on Turn off and quit.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { spawn } = require('child_process'), { once } = require('events'), readline = require('readline');
const { launch, tmp, until, cmd, stub } = require('../helpers');
const init = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'Fixture' } } }) + '\n';

module.exports = test => {
  if (process.platform === 'linux') test('ai mcp: hidden while off, refuses and allows clients, and removes its socket', async () => {
    const home = tmp(), socket = path.join(home, '.datalabs-mcp', 'rpc.sock');
    const { app, page } = await launch(tmp(), { env: { ARCHOS_AI_PREVIEW: '1', HOME: home } });
    const listed = async () => {
      await page.keyboard.press('Control+k'); await page.fill('#pal-q', 'mcp server');
      const n = await page.locator('#pal-list .pal-i').count(); await page.keyboard.press('Escape');
      return [n, await page.locator('#bar [data-cmd=mcp]').count()];
    };
    const answer = response => stub(app, 'showMessageBox', { response });
    const listening = async want => { for (let i = 0; i < 100 && fs.existsSync(socket) !== want; i++) await new Promise(r => setTimeout(r, 50)); assert.strictEqual(fs.existsSync(socket), want); };
    const connect = async () => {
      const shim = spawn(process.execPath, [path.join(__dirname, '../../datalabs-mcp.js')], { env: { ...process.env, HOME: home }, stdio: ['pipe', 'pipe', 'ignore'] });
      shim.stdin.write(init);
      const lines = readline.createInterface({ input: shim.stdout })[Symbol.asyncIterator](), next = async () => (await lines.next()).value;
      return { shim, next, exit: once(shim, 'exit'), reply: JSON.parse(await next()) };
    };
    const setup = async (...names) => { await page.keyboard.press('F1'); await page.click('#ai-open'); for (const name of names) await page.locator('#ai-dlg').getByRole('button', { name, exact: true }).click(); };
    await until(page, () => !!document.getElementById('ai-ask'));
    assert.deepStrictEqual(await listed(), [0, 0]);
    assert.ok((await page.evaluate(() => api.ai.mcp())).error);
    await answer(1); await setup('Local', 'Continue');
    await page.locator('#ai-dlg').getByText('Data terms accepted').waitFor(); await page.click('#ai-dlg menu button:last-child');
    assert.deepStrictEqual(await listed(), [1, 1]);
    await answer(0); await cmd(page, 'mcp'); assert.ok(!fs.existsSync(socket), 'Cancel starts nothing');
    await answer(1); await cmd(page, 'mcp'); await listening(true);
    if (process.env.AI_SHOTS) await page.screenshot({ path: `${process.env.AI_SHOTS}/ai-mcp.png` });
    await answer(0); const refused = await connect();
    assert.strictEqual(refused.reply.error.code, -32000); await refused.exit;
    await answer(1); const allowed = await connect();
    assert.strictEqual(allowed.reply.result.serverInfo.name, 'datalabs-mcp');
    // The view lists exactly the bytes the client received: newest first, five at most, no refusals, as text.
    const view = page.locator('#mcp-shared'), bodies = () => view.locator('pre').allTextContents();
    const send = m => allowed.shim.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
    const read = async (name, args) => { send({ id: 7, method: 'tools/call', params: { name, arguments: args } }); return allowed.next(); };
    const shows = async want => { await page.waitForFunction(w => JSON.stringify([...document.querySelectorAll('#mcp-shared pre')].map(p => p.textContent)) === w, JSON.stringify(want)); assert.deepStrictEqual(await bodies(), want); };
    await page.evaluate(() => applyModel({ ...M, e: [{ id: 'x1', n: '<img src=x onerror=alert(1)> Étage', x: 0, y: 0, a: [{ id: 'x2', n: 'code', t: 'INT', k: 'pk' }] }], r: [] }));
    send({ method: 'notifications/initialized' });
    await cmd(page, 'mcpShared'); await view.getByText('Connected. Nothing shared yet.').waitFor();
    const got = [];
    for (const [name, args] of [['get_model_summary'], ['list_entities'], ['get_entity_structure', { entity: 'E1' }], ['get_relationships'], ['lint_report'], ['list_entities']]) {
      const line = await read(name, args), start = '{"jsonrpc":"2.0","id":7,"result":';
      assert.ok(line.startsWith(start), line); got.unshift(line.slice(start.length, -1));
      await shows(got.slice(0, 5));
    }
    assert.match(got[0], /Étage/); assert.strictEqual(await view.locator('img').count(), 0);
    assert.ok(JSON.parse(await read('apply')).error); await shows(got.slice(0, 5));
    if (process.env.AI_SHOTS) await page.screenshot({ path: `${process.env.AI_SHOTS}/mcp-shared.png` });
    await view.getByRole('button', { name: 'Close' }).click(); await shows([]);
    await cmd(page, 'mcpShared'); await shows(got.slice(0, 5));
    allowed.shim.stdin.end(); await allowed.exit; await view.getByText('Waiting for a client.').waitFor(); await shows([]);
    await view.getByRole('button', { name: 'Close' }).click();
    const last = await connect(); assert.ok(last.reply.result);
    await setup('Turn off'); await last.exit; await listening(false);
    await page.click('#ai-dlg menu button:last-child'); assert.deepStrictEqual(await listed(), [0, 0]);
    await page.evaluate(() => api.ai.enable()); await page.evaluate(() => api.ai.mcp()); await listening(true);
    await app.close(); await listening(false);
  });
};
