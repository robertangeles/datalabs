const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { spawn } = require('node:child_process'), readline = require('node:readline');
const { launch, stub, tmp, until } = require('../helpers');
const { createProvider, assertOnlyModelDiscovery, answer, status } = require('../ai-fakes/provider');
const { addRel, syncFks } = require('../../model');
const { materialize } = require('../../ddl');

const col = (id, n, pk) => ({ id, n, pn: n, t: 'INT', ...(pk ? { pk } : {}) });
const table = (id, n, ...a) => ({ id, n, pn: n, x: 0, y: 0, a });
function fixture(level, source, owned) {
  const room = table('room', 'room', col('rk', 'room_id', true));
  const ward = table('ward', 'ward', col('wk', 'ward_id', true));
  const bed = table('bed', 'bed', col('bk', 'bed_id', true));
  const root = { name: 'Compare fixture', target: 'postgres', e: [room, ward, bed], r: [] };
  if (source) {
    room.sec = { cls: 'restricted' }; room.a.push(col('note', 'synthetic_note'));
    bed.a.push(col('public', 'public_detail'));
    if (level === 'physical') {
      const lab = table('lab', 'synthetic_lab', col('labkey', 'synthetic_key', true));
      lab.sec = { pii: true }; root.e.push(lab);
      addRel(root, lab.id, ward.id); syncFks(root);
      const fk = ward.a.find(a => a.fk); fk.n = fk.pn = 'synthetic_fk';
    }
  }
  if (owned) materialize(root);
  if (source && owned) {
    // Legacy independent source: an ambiguous column has no usable logical origin.
    const p = root.physical[0]; delete p.aiOrigins;
    p.owned.entities.find(e => e.n === 'ward').a.push(col('legacy', 'synthetic_legacy'));
  }
  return root;
}

async function readMcp(home) {
  const socket = path.join(home, '.datalabs-mcp', 'rpc.sock');
  for (let i = 0; i < 100 && !fs.existsSync(socket); i++) await new Promise(r => setTimeout(r, 50));
  assert.ok(fs.existsSync(socket));
  const shim = spawn(process.execPath, [path.join(__dirname, '../../datalabs-mcp.js')], { env: { ...process.env, HOME: home }, stdio: ['pipe', 'pipe', 'ignore'] });
  const lines = readline.createInterface({ input: shim.stdout })[Symbol.asyncIterator]();
  async function rpc(id, method, params) {
    shim.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    if (id === undefined) return;
    const line = (await lines.next()).value, reply = JSON.parse(line);
    assert.ok(reply.result && !reply.result.isError, line);
    return line;
  }
  try {
    await rpc(1, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'Fixture' } });
    await rpc(undefined, 'notifications/initialized');
    const read = (name, args = {}) => rpc(2, 'tools/call', { name, arguments: args });
    const list = await read('list_entities');
    const structures = [];
    for (const entity of new Set(list.match(/\bE\d+\b/g))) structures.push(await read('get_entity_structure', { entity }));
    return [list, ...structures, await read('get_relationships')].join('\n');
  } finally { shim.stdin.end(); }
}

async function checkKeyringRefusal({ app, page, ud, fake }) {
  const options = path.join(ud, 'options.json'), secrets = path.join(ud, 'secrets.json');
  const saved = Buffer.from('{"db:synthetic":"c3ludGhldGlj"}\n');
  fs.writeFileSync(secrets, saved, { mode: 0o600 });
  const openHelp = async id => {
    await until(page, button => !!document.getElementById(button), id);
    await page.keyboard.press('F1'); await page.click(`#${id}`);
  };
  await openHelp('ai-open');
  const setup = page.locator('#ai-dlg');
  const button = (within, name) => within.getByRole('button', { name, exact: true });
  const press = name => button(setup, name).click();
  await press('Cloud'); await press('Continue');
  await setup.getByText('Data terms accepted for Anthropic. No connection was made.', { exact: true }).waitFor();
  const key = setup.getByLabel('API key');
  const storage = () => page.evaluate(() => [Object.entries(localStorage), Object.entries(sessionStorage)]);
  const priorStorage = await storage();
  const marker = 'synthetic-refused-key-e3';
  for (const mode of ['win32', 'darwin', 'unavailable', 'basic_text']) {
    const simulated = { win32: 'Windows', darwin: 'macOS' }[mode];
    // Simulate the platform in the disposable Linux Electron process, not native storage.
    await app.evaluate(({ safeStorage }, { kind, simulated }) => {
      if (simulated) Object.defineProperty(process, 'platform', { value: kind });
      safeStorage.isAsyncEncryptionAvailable = async () => kind === 'basic_text';
      safeStorage.getSelectedStorageBackend = simulated ? undefined : () => kind;
      globalThis.e3EncryptCalls = 0;
      safeStorage.encryptStringAsync = async () => { globalThis.e3EncryptCalls++; throw new Error('Unexpected encryption'); };
    }, { kind: mode, simulated });
    await press('Back'); await press('Cloud'); await press('Continue');
    await setup.getByText(/^Secure storage is unavailable\. Unlock your OS keyring/).waitFor({ timeout: 5000 });
    const priorOptions = fs.readFileSync(options);
    assert.ok(await key.isDisabled() && await button(setup, 'Save key').isDisabled());
    assert.deepEqual(await page.evaluate(value => api.ai.setKey('anthropic', value), marker), { error: 'API key not saved: no OS keyring available' });
    assert.equal(await key.inputValue(), '');
    assert.deepEqual(await page.evaluate(() => api.ai.status('anthropic')), { configured: false, unavailable: true });
    assert.equal(await app.evaluate(() => globalThis.e3EncryptCalls), 0);
    assert.equal(await app.evaluate((_, value) => Object.values(process.env).some(s => s.includes(value)), marker), false);
    assert.deepEqual(fs.readFileSync(secrets), saved, 'secret store bytes unchanged');
    assert.deepEqual(fs.readFileSync(options), priorOptions, 'options bytes unchanged during refusal');
    assert.deepEqual(await storage(), priorStorage, 'browser storage unchanged during refusal');
    assert.equal(fake.connections.length, 0, 'no loopback connection during refusal');
    if (simulated) {
      const visible = await setup.innerText();
      assert.equal(visible.includes(marker), false, `${simulated} refusal must not echo the key`);
      assert.equal(/linux|gnome|kwallet|libsecret|secret service/i.test(visible), false, `${simulated} refusal must not give Linux guidance`);
      if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, `e3-${mode}-refusal.png`) });
      await press('Close');
      // Restore storage availability so an unavailable backend cannot mask a saved key.
      await app.evaluate(({ safeStorage }) => { safeStorage.isAsyncEncryptionAvailable = async () => true; });
      await openHelp('ai-open'); await press('Cloud'); await press('Continue');
      await setup.getByText('No saved API key. Connection not tested.', { exact: true }).waitFor();
      assert.deepEqual(await page.evaluate(() => api.ai.status('anthropic')), { configured: false });
      assert.equal(await key.inputValue(), '');
      await app.evaluate(() => { Object.defineProperty(process, 'platform', { value: 'linux' }); });
      console.log(`E3 simulated ${simulated}: API key not saved: no OS keyring available; no echo or Linux guidance; reopened with storage available, no saved key.`);
    }
    console.log(`E3 ${mode}: visible refusal, empty input, no encryption, secrets/options/browser storage unchanged, no key in environment, zero loopback connections.`);
  }
  if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, 'e3-keyring-refusal.png') });
  await press('Back');
  await setup.getByText('Use a local model server without an API key.', { exact: true }).waitFor();
  assert.equal(fake.connections.length, 0, 'no connection before Local consent');
  fake.script(status(200, { data: [] }));
  await press('Local'); await press('Continue');
  await setup.getByText('Data terms accepted for the local model.', { exact: true }).waitFor();
  await setup.getByText('No local model found', { exact: true }).waitFor();
  assert.equal(await key.count(), 0);
  await setup.getByText('Advanced', { exact: true }).click();
  await setup.getByLabel('Local port').fill(String(fake.port)); await press('Save port');
  await setup.getByText('Local port saved.', { exact: true }).waitFor();
  await setup.getByLabel('Local model name').fill('synthetic-model'); await press('Save model');
  await setup.getByText('Local model saved.', { exact: true }).waitFor();
  await press('Close'); await openHelp('ai-ask');
  const chat = page.locator('#ai-chat');
  await chat.getByLabel('Provider', { exact: true }).selectOption('local');
  assert.equal(await chat.getByLabel('Model name').inputValue(), 'synthetic-model');
  await chat.getByLabel('Question').fill('List the tables.');
  await button(chat, 'Send').click();
  await chat.getByRole('heading', { name: 'Check before sending' }).waitFor();
  assertOnlyModelDiscovery(fake);
  const exact = await chat.getByLabel('Exact request').textContent();
  fake.script(answer('The compared model describes a ward.'));
  await button(chat, 'Send').click();
  await chat.getByText('The compared model describes a ward.', { exact: true }).waitFor();
  assert.equal(fake.count, 2);
  assert.equal(fake.connections.length, 2);
  const { method, url, headers, body } = fake.requests[1];
  assert.deepEqual([method, url, body], ['POST', '/v1/chat/completions', Buffer.from(exact)]);
  for (const header of ['authorization', 'x-api-key']) assert.equal(headers[header], undefined);
  assert.equal(body.includes(marker), false);
  assert.deepEqual(fs.readFileSync(secrets), saved);
  console.log('E3 Local: one unauthenticated, bodyless lookup, then one exact explicit Send and a visible answer; secret store unchanged.');
}

module.exports = test => {
  const cases = [['physical', false], ['physical', true], ['logical', false], ['logical', true], ['logical', false, true]];
  for (const [level, toTarget, keyring] of cases) {
    if (process.platform !== 'linux') continue;
    const disable = level === 'logical' && !toTarget && !keyring;
    const title = keyring ? 'E3 refuses a hosted key without a keyring and Local works without a key' :
      `${level} ${toTarget ? 'into target file' : 'into current model'} holds copied metadata after reopen${disable ? ' and E17 Turn off stops sharing' : ''}`;
    test(`ai compare: ${title}`, async () => {
      const home = tmp(), ud = tmp(), left = path.join(home, 'left.erm'), right = path.join(home, 'right.erm');
      const phy = level === 'physical', dest = toTarget ? right : left, fake = await createProvider();
      let app;
      try {
        fs.writeFileSync(left, JSON.stringify(fixture(level, toTarget, phy)));
        fs.writeFileSync(right, JSON.stringify(fixture(level, !toTarget, phy && toTarget)));
        fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port, 'dir.reports': home }));
        const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: home } });
        app = started.app; const { page } = started;
        const command = id => page.evaluate(i => CMDS[i](), id);
        const open = async file => {
          await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
          await command('open'); await until(page, f => cur === f, file);
          await page.evaluate(v => { const s = document.getElementById('viewmode'); s.value = v; s.dispatchEvent(new Event('change')); }, level);
          await until(page, v => VIEW === v, level);
        };
        await open(left); await command('compare');
        await page.check('#cw-body input[value=file]');
        await stub(app, 'showOpenDialog', { canceled: false, filePaths: [right] });
        const next = () => page.click('#cw-next');
        await next(); await page.locator('#cw-body input[name=cw-model]').first().check(); await next();
        if (phy && toTarget) await page.check('#cw-gen');
        await next(); await next(); await until(page, () => cw.page === 'results');
        const picked = await page.evaluate(dir => {
          const adds = [];
          for (const row of cw.rows) {
            const ops = (dir === 'toTarget' ? row.a : row.b)?.ops || [];
            if (ops.some(o => ['createTable', 'addColumn', 'lAddAttr'].includes(o.op))) {
              row.res = dir; adds.push(...ops.filter(o => ['createTable', 'addColumn', 'lAddAttr'].includes(o.op)).map(o => o.op));
            }
          }
          cwUpdate(); cwRender(); return adds;
        }, toTarget ? 'toTarget' : 'toCurrent');
        assert.ok(picked.includes(phy ? 'createTable' : 'lAddAttr'));
        if (phy) assert.ok(picked.includes('addColumn'));
        if (phy && toTarget) {
          await next();
          const { dir } = await page.evaluate(() => api.reportDir());
          await page.fill('#cw-file', path.join(dir, 'compare.sql'));
        }
        await stub(app, 'showMessageBox', { response: 0 }); await page.click('#cw-finish'); await page.locator('#cw').waitFor({ state: 'hidden' });
        if (!toTarget) {
          await page.keyboard.press('Control+s'); await until(page, () => !document.title.includes('*'));
          await command('closeModel'); await until(page, f => !docs.some(d => d.path === f), dest);
        }
        await open(dest);
        const hidden = ['synthetic_note', ...(phy ? ['synthetic_lab', 'synthetic_key', 'synthetic_fk'] : []), ...(phy && toTarget ? ['synthetic_legacy'] : [])];
        const present = await page.evaluate(() => M.e.flatMap(e => [e.n, ...e.a.flatMap(a => [a.n, a.pn])]));
        for (const n of hidden) assert.ok(present.includes(n), `reopened model retains ${n}: ${present}`);
        assert.ok(present.includes('public_detail'));
        await stub(app, 'showMessageBox', { response: 1 });
        if (keyring) { await checkKeyringRefusal({ app, page, ud, fake }); return; }
        await until(page, () => !!document.getElementById('ai-ask'));
        await page.evaluate(async () => { await api.ai.enable(); await api.ai.acceptTerms('local'); });
        await command('mcp'); const mcp = await readMcp(home);
        await page.keyboard.press('F1'); await page.click('#ai-ask');
        const chat = page.locator('#ai-chat');
        const checkLabels = !phy && toTarget; // Leave the current-model E17 turn-off case independent.
        const source = 'AI-generated, unverified · the local model · synthetic-model';
        const destination = /^To: synthetic-model, on this computer$/;
        const addressedSend = chat.getByRole('button', { name: 'Send', exact: true,
          description: destination });
        const identifiesDestination = async turn => {
          assert.ok(await chat.getByText(destination).isVisible(), `DR-22: ${turn} preview displays its destination`);
          assert.ok(await addressedSend.isVisible(), `DR-22: ${turn} Send identifies its provider and model`);
        };
        await chat.getByLabel('Model name').fill('synthetic-model'); await chat.getByLabel('Question').fill('Describe the model');
        await chat.getByRole('button', { name: 'Send', exact: true }).click();
        const send = chat.getByRole('button', { name: 'Send', exact: true }); await send.waitFor();
        if (checkLabels) await identifiesDestination('first');
        const preview = await chat.getByLabel('Exact request').textContent();
        assert.equal(fake.connections.length, 0, 'first preview has not reached the provider');
        fake.script(answer('The compared model describes a ward.'));
        await send.click();
        await chat.locator('.ai-answer').getByText('The compared model describes a ward.', { exact: true }).waitFor();
        await chat.getByText(source, { exact: true }).waitFor();
        assert.equal(fake.count, 1); assert.deepEqual(fake.requests[0].body, Buffer.from(preview));
        for (const output of [preview, mcp]) {
          assert.match(output, /room_id/);
          assert.match(output, /public_detail/);
        }
        const leaked = output => hidden.filter(n => output.includes(n)).join(',');
        assert.equal(`chat wire: ${leaked(preview)}; MCP: ${leaked(mcp)}`, 'chat wire: ; MCP: ');
        if (checkLabels) {
          await chat.getByLabel('Question').fill('Which tables have a primary key?');
          // Same destination and content: no card, so the line under the box says where the one press goes.
          assert.ok(await chat.locator('#ai-chat-line').getByText('On this computer').isVisible(), 'DR-22: second question shows where it goes');
          assert.equal(await chat.getByLabel('Model name').inputValue(), 'synthetic-model');
          assert.equal(fake.count, 1, 'typing the second question has not reached the provider');
          fake.script(answer('The ward and room tables have primary keys.'));
          await send.click();
          const answers = chat.locator('.ai-answer');
          const second = answers.nth(1);
          await second.getByText('The ward and room tables have primary keys.', { exact: true }).waitFor();
          assert.equal(await answers.count(), 2);
          assert.equal(fake.count, 2);
          await chat.getByRole('button', { name: 'What was sent', exact: true }).click();
          assert.ok(await chat.getByText(destination).isVisible(), 'DR-22: the sent request names its destination');
          assert.deepEqual(fake.requests[1].body, Buffer.from(await chat.getByLabel('Exact request').textContent()));
          for (const [i, reply] of ['The compared model describes a ward.', 'The ward and room tables have primary keys.'].entries()) {
            const turn = answers.nth(i);
            assert.ok(await turn.getByText(reply, { exact: true }).isVisible());
            assert.ok(await turn.locator('header').getByText(source, { exact: true }).isVisible(), `DR-22: answer ${i + 1} identifies its provider and model in its header`);
          }
          console.log(`DR-22: the first Send and the second request summary named synthetic-model on this computer; both answer headers read “${source}”; 2 loopback requests.`);
        }
        if (!disable) return;
        await app.evaluate(({ safeStorage }) => {
          safeStorage.isAsyncEncryptionAvailable = async () => true;
          safeStorage.getSelectedStorageBackend = () => 'gnome_libsecret';
          safeStorage.encryptStringAsync = async s => Buffer.from(s).reverse();
          safeStorage.decryptStringAsync = async b => ({ result: Buffer.from(b).reverse().toString(), shouldReEncrypt: false });
        });
        assert.deepEqual(await page.evaluate(() => api.ai.setKey('openai', 'synthetic-compare')), { ok: true });
        assert.equal((await page.evaluate(() => api.ai.status('openai'))).configured, true);
        // Status is unavailable while off. Compare the disposable keyring bytes without re-enabling.
        const stored = () => fs.readFileSync(path.join(ud, 'secrets.json'));
        const before = stored();
        const request = await page.evaluate(() => ({ docId: curDoc.id, model: JSON.parse(snap()), provider: 'local', modelName: 'synthetic-model', mode: 'ask', question: 'Describe the room' }));
        const pending = await page.evaluate(r => api.ai.preview(r), request);
        assert.ok(pending.previewId);
        assert.equal(fake.connections.length, 1);
        await chat.getByRole('button', { name: 'Help', exact: true }).click(); await page.click('#ai-open');
        const setup = page.locator('#ai-dlg');
        assert.equal(await chat.isVisible(), true);
        await setup.getByRole('button', { name: 'Turn off', exact: true }).click();
        await setup.getByText('AI Assistant is off.').waitFor();
        assert.equal(await chat.isVisible(), false);
        assert.deepEqual(await page.evaluate(([doc, id]) => api.ai.send(doc, id), [request.docId, pending.previewId]), { error: 'off' });
        assert.deepEqual(await page.evaluate(r => api.ai.preview(r), request), { error: 'off' });
        assert.equal(fake.connections.length, 1);
        assert.equal(fake.count, 1);
        assert.ok(before.equals(stored()), 'Turn off preserves the stored synthetic key');
      } finally { if (app) await app.close(); await fake.close(); }
    });
  }
};
