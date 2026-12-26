// AI Assistant wiring: no ai:* handler on a normal launch; a preview launch serves setup, keys, Turn off and Clear.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { cmd, launch, stub, tmp } = require('../helpers');
const channels = app => app.evaluate(({ ipcMain }) => [...ipcMain._invokeHandlers.keys()].filter(k => k.startsWith('ai:')));

module.exports = test => {
  test('ai preview: a normal launch has no ai handler', async () => {
    delete process.env.ARCHOS_AI_PREVIEW;
    const { app, page } = await launch(tmp());
    assert.deepStrictEqual(await channels(app), []);
    await assert.rejects(page.evaluate(() => api.ai.enable()), /No handler/);
    await app.close();
  });

  for (const scenario of ['age-only', 'size-only', 'combined']) test(`ai preview audit retention: ${scenario}`, async () => {
    const ud = tmp(), log = path.join(ud, 'ai-audit.jsonl');
    const cap = 10_000_000, now = Date.now();
    const row = (days, i) => JSON.stringify({
      v: 1, ts: new Date(now - days * 86_400_000).toISOString(), app: '1.0.0', event: 'answer',
      model: 'fixture/' + 'm'.repeat(56), sha256_out: 'a'.repeat(64), ms: 100_000 + i,
    }) + '\n';
    const lineBytes = Buffer.byteLength(row(89, 0)), fits = Math.floor(cap / lineBytes);
    const ageOnly = scenario === 'age-only';
    const fresh = Array.from({ length: ageOnly ? 3 : fits + 2 }, (_, i) => row(89, i));
    // Put an expired row after fresh ones so the combined case also tests which bytes count toward the cap.
    const seed = scenario === 'size-only' ? fresh.join('') : row(91, 0) + fresh.join('') + row(91, 1);
    const initial = Buffer.from(ageOnly ? seed + row(1, 0).slice(0, -1) : seed);
    assert.ok(ageOnly ? initial.length < cap : initial.length > cap, 'fixture straddles the size cap');
    fs.writeFileSync(log, initial, { mode: 0o600 });
    const keep = fresh.slice(-fits), expected = Buffer.from(keep.join(''));
    const preview = { env: { ARCHOS_AI_PREVIEW: '1' } };
    const { app, page } = await launch(ud, preview);
    try {
      const retained = fs.readFileSync(log);
      assert.ok(retained.length <= cap, `retained ${retained.length} bytes (max ${cap})`);
      assert.ok(retained.equals(expected), `expected exactly ${keep.length} complete original eligible records`);
      console.log(`  ${scenario}: ${initial.length} -> ${retained.length} bytes; ${keep.length} original records retained`);
      if (scenario === 'combined') {
        await stub(app, 'showMessageBox', { response: 1 });
        await cmd(page, 'options');
        const settings = page.locator('#opt');
        await settings.getByRole('button', { name: 'Clear log', exact: true }).click();
        await settings.getByText('Log cleared.', { exact: true }).waitFor();
        assert.strictEqual(fs.statSync(log).size, 0, 'confirmed Clear emptied the audit log');
        console.log('  Clear log in Options: 0 bytes');
      }
    } finally { await app.close(); }
    if (scenario === 'combined') {
      const { app: restarted } = await launch(ud, preview);
      try {
        assert.strictEqual(fs.statSync(log).size, 0, 'cleared audit records did not return after restart');
        console.log('  Same profile after restart: 0 bytes');
      } finally { await restarted.close(); }
    }
  });

  test('ai preview: enable, accept, save and remove a key, turn off', async () => {
    const ud = tmp();
    process.env.ARCHOS_AI_PREVIEW = '1';
    const { app, page } = await launch(ud).finally(() => delete process.env.ARCHOS_AI_PREVIEW);
    await app.evaluate(({ safeStorage }) => Object.assign(safeStorage, {
      isAsyncEncryptionAvailable: async () => true, getSelectedStorageBackend: () => 'gnome_libsecret',
      encryptStringAsync: async t => Buffer.from([...t].reverse().join('')),
      decryptStringAsync: async b => ({ result: [...String(b)].reverse().join('') }),
    }));
    await stub(app, 'showMessageBox', { response: 1 });
    const run = (fn, arg) => page.evaluate(fn, arg);
    assert.deepStrictEqual(await run(() => api.ai.enable()), { ok: true });
    assert.deepStrictEqual(await run(() => api.ai.acceptTerms('openai')), { ok: true });
    // K-CRED-6: check the entire disposable store, not just the renderer's status.
    const file = path.join(ud, 'secrets.json');
    const saved = () => JSON.parse(fs.readFileSync(file, 'utf8'));
    const unrelated = { 'ai:anthropic': 'fixture-other', 'db:fixture': 'fixture-db' };
    fs.writeFileSync(file, JSON.stringify(unrelated), { mode: 0o600 });
    assert.deepStrictEqual(await run(() => api.ai.setKey('openai', 'sk-test-12345678')), { ok: true });
    assert.deepStrictEqual(await run(() => api.ai.status('openai')), { configured: true, lastFour: '5678' });
    const original = saved()['ai:openai'];
    assert.ok(original);
    const replacement = 'synthetic-replacement-4321';
    assert.deepStrictEqual(await run(key => api.ai.setKey('openai', key), replacement), { ok: true });
    assert.deepStrictEqual(await run(() => api.ai.status('openai')), { configured: true, lastFour: '4321' });
    assert.notStrictEqual(saved()['ai:openai'], original);
    assert.deepStrictEqual(saved(), { ...unrelated, 'ai:openai': Buffer.from(replacement).reverse().toString('base64') });
    assert.deepStrictEqual(await run(() => api.ai.revokeKey('openai')), { ok: true });
    assert.deepStrictEqual(await run(() => api.ai.status('openai')), { configured: false });
    assert.deepStrictEqual(saved(), unrelated);
    assert.deepStrictEqual(await run(() => api.ai.turnOff()), { ok: true });
    await app.close();
  });
};
