const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { EventEmitter, once } = require('node:events');
const { createBroker } = require('../../ai-install-broker');
const fakeProvider = require('../fake-openrouter-qa');
const { cmd, launch, stub, tmp, trackAiPreviews, until } = require('../helpers');

module.exports = test => {
  if (process.platform !== 'linux') return;
  for (const accept of [false, true]) test(`ai isolated OpenRouter: ${accept ? 'accept, save, reopen and undo' : 'reject without a change'}`, async () => {
    const home = tmp(), file = path.join(home, 'sales.erm');
    const model = 'deepseek/deepseek-v4.1-flash-1214';
    const addition = { op: 'addAttr', e: 'E1', ref: 'rec', n: 'recorded_on', t: 'DATE', nn: false };
    const advice = JSON.stringify({ recommendations: [{ operations: [addition], requires: [] }] });
    const approval = new EventEmitter(), writes = [], replies = [advice, JSON.stringify([{ apply: ['C1'] }])];
    let fallbacks = 0;
    const forbidden = () => { fallbacks++; throw Error('Unexpected ordinary provider operation'); };
    const host = createBroker({ run: forbidden, send: forbidden, catalog: forbidden, qaOpenRouter: {
      lookup: async () => 'synthetic-slot-only',
      approve: (request, permit, signal) => request.op === 'catalog' ? permit : new Promise(resolve => {
        signal.addEventListener('abort', () => resolve(false), { once: true });
        approval.emit('exact', request, () => resolve(permit));
      }),
    } });
    const restoreProvider = fakeProvider(({ path }, body) => {
      writes.push({ path, body });
      return { bodyText: JSON.stringify({ provider: 'Another inference provider', choices: [{ message: { content: replies.shift() } }] }) };
    });
    const hostFile = path.join(home, 'slot'), socket = path.join(home, 'app');
    const broker = createBroker({ run: forbidden, send: forbidden, catalog: forbidden, qaOpenRouterSocket: hostFile });
    let app;
    try {
      await host.serve(hostFile); await broker.serve(socket);
      fs.writeFileSync(file, JSON.stringify({ name: 'Sales', target: 'postgres', r: [], e: [
        { id: 'sales', n: 'Sales', x: 0, y: 0, a: [{ id: 'sid', n: 'sale_id', t: 'INT', pk: true }] },
      ] }));
      const started = await launch(home, { env: { HOME: home, DBUS_SESSION_BUS_ADDRESS: `unix:path=${home}/no-bus`,
        ARCHOS_AI_PREVIEW: '1', ARCHOS_AI_SINGLE_INSTALL: '1', ARCHOS_AI_SINGLE_OPENROUTER: '1' } });
      app = started.app; const { page } = started;
      await app.evaluate((_, socket) => {
        const fs = process.getBuiltinModule('node:fs'), net = process.getBuiltinModule('node:net');
        const exists = fs.existsSync, connect = net.createConnection;
        fs.existsSync = file => exists(file === '/run/adl/host' ? socket : file);
        net.createConnection = opts => { if (opts?.path !== '/run/adl/host') throw Error('Unexpected app socket'); return connect({ path: socket }); };
      }, socket);
      const capture = await trackAiPreviews(app);
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
      await cmd(page, 'open'); await until(page, f => cur === f, file);
      await page.selectOption('#viewmode', 'logical'); await until(page, () => VIEW === 'logical');
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.hostedModels('openrouter')), { error: 'unavailable' });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('openrouter')), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.status('openrouter')), { configured: true });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), question = chat.getByLabel('Question'), review = page.locator('#ai-review');
      await require('../helpers').chooseProvider(chat, 'openrouter'); await require('../helpers').chooseHosted(chat, model);
      const snapshot = () => page.evaluate(() => [snap(), hi, hist.slice()]);
      const before = await snapshot();
      const submit = async (text, mode) => {
        const count = writes.length, pending = once(approval, 'exact', { signal: AbortSignal.timeout(8000) });
        await question.fill(text);
        const [[request, allow]] = await Promise.all([pending, question.press('Enter')]), preview = await capture();
        assert.equal(writes.length, count, 'nothing reached the downstream before approval');
        assert.deepEqual([preview.request.provider, preview.request.mode, request.provider, request.model], ['openrouter', mode, 'openrouter', model]);
        assert.deepEqual(Buffer.from(request.preview), Buffer.from(preview.result.body));
        assert.equal(request.body, request.preview);
        const wire = JSON.parse(request.body);
        assert.deepEqual(Object.keys(wire), ['model', 'stream', 'messages']);
        assert.equal(wire.model, model);
        allow();
        return { path: '/api/v1/chat/completions', body: request.body };
      };
      const first = await submit('What edits do you recommend?', 'ask');
      await chat.getByText('C1: Add nullable recorded_on DATE to Sales', { exact: true }).waitFor();
      assert.deepEqual(await snapshot(), before);
      assert.equal(await review.isVisible(), false);
      const second = await submit('Apply C1.', 'propose');
      await review.getByRole('button', { name: 'Reject', exact: true }).waitFor();
      assert.match(await review.innerText(), /1 addition/);
      assert.deepEqual(writes, [first, second]);
      assert.equal(fallbacks, 0);
      assert.deepEqual(await snapshot(), before);
      if (!accept) {
        await review.getByRole('button', { name: 'Reject', exact: true }).click();
        assert.deepEqual(await snapshot(), before);
        return;
      }
      const original = fs.readFileSync(file), copy = path.join(home, 'saved.erm');
      await review.getByRole('button', { name: 'Accept all (one undo step)', exact: true }).click();
      await chat.getByText('Changes applied. One Undo restores the model.').waitFor();
      const [after, index] = await snapshot(), expected = JSON.parse(before[0]);
      const added = JSON.parse(after).e[0].a.at(-1);
      assert.ok(added.id);
      expected.e[0].a.push({ id: added.id, n: 'recorded_on', t: 'DATE', pk: false, nn: false });
      assert.equal(index, before[1] + 1);
      assert.deepEqual(JSON.parse(after), expected);
      await chat.getByRole('button', { name: 'Collapse', exact: true }).click();
      await stub(app, 'showSaveDialog', { canceled: false, filePath: copy });
      await cmd(page, 'saveAs'); await until(page, f => cur === f, copy);
      assert.deepEqual(fs.readFileSync(file), original);
      await page.keyboard.press('Control+z'); await until(page, b => snap() === b, before[0]);
      assert.equal(fallbacks, 0); assert.deepEqual(writes, [first, second]);
      await app.close(); app = null;
      const fresh = fs.mkdtempSync(path.join(home, 'fresh-'));
      const reopened = await launch(fresh, { env: { HOME: fresh, DBUS_SESSION_BUS_ADDRESS: `unix:path=${fresh}/no-bus` } });
      app = reopened.app;
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [copy] });
      await cmd(reopened.page, 'open'); await until(reopened.page, f => cur === f, copy);
      assert.deepEqual(await reopened.page.evaluate(() => JSON.parse(snap())), expected);
    } finally {
      try { await app?.close(); } finally {
        await broker.close(); await host.close(); fs.rmSync(home, { recursive: true }); restoreProvider();
      }
    }
  });
};
