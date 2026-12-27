// MCP server switch in the real app, with the real stdio command: shown only while AI is on, each client asked for, socket gone on Turn off and quit.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { spawn } = require('child_process'), { once } = require('events'), readline = require('readline');
const { launch, tmp, until, cmd, stub } = require('../helpers');
const init = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'Fixture' } } }) + '\n';

module.exports = test => {
  if (process.platform === 'linux') test('ai mcp: hidden while off, refuses and allows clients, and removes its socket', async () => {
    const home = tmp(), data = tmp(), socket = path.join(home, '.datalabs-mcp', 'rpc.sock');
    const { app, page } = await launch(data, { env: { ARCHOS_AI_PREVIEW: '1', HOME: home } });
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
    assert.deepStrictEqual(await listed(), [1, 0]);
    // Options > AI Assistant holds all three; visiting and leaving starts, shares and changes nothing.
    const opt = page.locator('#opt'), settings = () => page.evaluate(() => api.optionsGet().then(JSON.stringify));
    const tab = name => opt.getByRole('tab', { name, exact: true });
    const openOpt = async () => { await cmd(page, 'options'); await opt.locator('[data-page=ai]').click(); };
    const shot = async name => { if (process.env.AI_SHOTS) await page.screenshot({ path: `${process.env.AI_SHOTS}/${name}.png` }); };
    const kept = await settings();
    await openOpt(); await shot('tab-assistant');
    await tab('Assistant').press('ArrowRight'); await opt.getByText('No AI client can read your model.').waitFor(); await shot('tab-server-off');
    await tab('MCP Server').press('ArrowRight'); await opt.getByText('The MCP server is off.').waitFor(); await shot('tab-shared-off');
    await opt.locator('[data-page=app]').click(); await opt.locator('[data-page=ai]').click(); await opt.locator('#opt-cancel').click();
    assert.ok(!fs.existsSync(socket)); assert.strictEqual(await settings(), kept);
    await openOpt(); await tab('MCP Server').click();
    await answer(0); await opt.getByRole('button', { name: 'Start MCP server…' }).click(); assert.ok(!fs.existsSync(socket), 'Cancel starts nothing');
    await answer(1); await opt.getByRole('button', { name: 'Start MCP server…' }).click(); await listening(true);
    await opt.getByText('On for this run').waitFor(); await shot('tab-server-on');
    await tab('Shared with your AI client').click(); await opt.getByText('Waiting for a client.').waitFor();
    await opt.getByText('Proposals are not shown while Options is open.').waitFor();
    const size = (w, h) => app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setSize(...s), [w, h]);
    for (const [w, h] of [[1280, 800], [800, 600]]) { await size(w, h); await new Promise(r => setTimeout(r, 300)); await shot(`tab-shared-${w}`); }
    await size(1280, 1000);
    await tab('MCP Server').click(); await opt.getByRole('button', { name: 'Stop MCP server…' }).click(); await listening(false);
    await opt.getByText('No AI client can read your model.').waitFor(); await opt.locator('#opt-cancel').click();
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
    await cmd(page, 'mcpShared'); await view.getByText('Connected. Nothing shared yet.').waitFor(); assert.strictEqual(await view.locator('pre').count(), 0);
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
    // Change proposals: a separate switch, off by default. Only a real click on Accept changes the model.
    const tools = async () => { send({ id: 8, method: 'tools/list' }); return JSON.parse(await allowed.next()).result.tools.map(x => x.name); };
    const model = () => page.evaluate(() => snap()), before = await model(), review = page.locator('#ai-review');
    const propose = n => read('propose_changes', { ops: [{ op: 'renameEntity', e: 'E1', n }] });
    const minute = () => app.evaluate(() => { const now = Date.now; Date.now = () => now() + 60000; });
    assert.ok(!(await tools()).includes('propose_changes')); assert.ok(JSON.parse(await propose('Early')).error);
    await answer(0); await view.getByRole('button', { name: 'Allow change proposals…' }).click();
    assert.ok(!(await tools()).includes('propose_changes'), 'Cancel keeps it off');
    await answer(1); await view.getByRole('button', { name: 'Allow change proposals…' }).click();
    await view.getByRole('button', { name: 'Stop change proposals' }).waitFor(); assert.ok((await tools()).includes('propose_changes'));
    const receipt = await propose('Client name'); assert.ok(JSON.parse(receipt).result);
    await review.getByRole('cell', { name: 'Client name', exact: true }).waitFor(); assert.strictEqual(await model(), before);
    if (process.env.AI_SHOTS) await page.screenshot({ path: `${process.env.AI_SHOTS}/mcp-review.png` });
    const accept = review.getByRole('button', { name: 'Accept all (one undo step)' });
    await accept.evaluate(b => b.click()); assert.ok(await review.isVisible(), 'a scripted click is not an Accept');
    await review.getByRole('button', { name: 'Reject' }).click(); assert.strictEqual(await model(), before);
    assert.match(await propose('Too soon'), /One proposal a minute/); await minute();
    assert.strictEqual(await read('propose_changes', { ops: [{ op: 'renameEntity', e: 'E9', n: 'Nope' }] }), receipt, 'a refused proposal gets the same reply');
    await page.waitForFunction(() => /not shown/.test(document.getElementById('toast').textContent)); assert.strictEqual(await review.count(), 0); await minute();
    await propose('Voided'); await review.waitFor(); await page.evaluate(() => api.ai.mcpPropose()); await accept.click();
    await page.waitForFunction(() => /changed after|no longer/.test(document.getElementById('toast').textContent)); assert.strictEqual(await model(), before, 'stopping proposals voids the review');
    await page.evaluate(() => api.ai.mcpPropose()); await minute();
    await propose('Client name'); await review.waitFor(); await accept.click();
    await page.waitForFunction(() => M.e[0].n === 'Client name'); await view.getByRole('button', { name: 'Close' }).click(); await page.keyboard.press('Control+z'); await until(page, () => M.e[0].n !== 'Client name'); assert.strictEqual(await model(), before);
    const log = fs.readFileSync(path.join(data, 'ai-audit.jsonl'), 'utf8');
    assert.deepStrictEqual(log.trim().split('\n').map(l => JSON.parse(l)).filter(x => x.route === 'mcp').map(x => x.event), ['proposal', 'rejected', 'proposal', 'refused_stale', 'proposal', 'accepted']);
    assert.doesNotMatch(log, /Client name|Nope|Voided/);
    await cmd(page, 'mcpShared');
    allowed.shim.stdin.end(); await allowed.exit; await view.getByText('Waiting for a client.').waitFor(); await shows([]);
    await view.getByRole('button', { name: 'Close' }).click();
    const last = await connect(); assert.ok(last.reply.result);
    // An independent physical model still takes its logical table's classification.
    await page.evaluate(() => applyModel({ ...M, e: ['HealthRecord', 'Room'].map((n, i) => ({ id: 'h' + i, n, x: 0, y: 0, a: [{ id: 'hk' + i, n: n + 'Code', t: 'INT', pk: true }] })), r: [] }));
    await page.evaluate(() => { const v = document.getElementById('viewmode'); v.value = 'physical'; v.dispatchEvent(new Event('change')); }); await until(page, () => VIEW === 'physical');
      await stub(app, 'showMessageBox', { response: 0 }); await page.evaluate(() => CMDS.makeIndependent()); await until(page, () => isOwned(M)); await stub(app, 'showMessageBox', { response: 1 });
    await page.evaluate(() => { rootOf(M).e[0].sec = { cls: 'restricted' }; });
    last.shim.stdin.write([{ method: 'notifications/initialized' }, { id: 9, method: 'tools/call', params: { name: 'list_entities' } }].map(m => JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n').join(''));
    const tables = await last.next();
    assert.match(tables, /Room/); assert.doesNotMatch(tables, /HealthRecord/);
    await setup('Turn off'); await last.exit; await listening(false);
    await page.click('#ai-dlg menu button:last-child'); assert.deepStrictEqual(await listed(), [0, 0]);
    await page.evaluate(() => api.ai.enable()); await page.evaluate(() => api.ai.mcp()); await listening(true);
    await app.close(); await listening(false);
  });
};
