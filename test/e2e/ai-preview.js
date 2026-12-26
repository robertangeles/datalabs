// AI Assistant wiring: no ai:* handler on a normal launch; a preview launch serves setup, keys, Turn off and Clear.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp } = require('../helpers');
const channels = app => app.evaluate(({ ipcMain }) => [...ipcMain._invokeHandlers.keys()].filter(k => k.startsWith('ai:')));

module.exports = test => {
  test('ai preview: a normal launch has no ai handler', async () => {
    delete process.env.ARCHOS_AI_PREVIEW;
    const { app, page } = await launch(tmp());
    assert.deepStrictEqual(await channels(app), []);
    await assert.rejects(page.evaluate(() => api.ai.enable()), /No handler/);
    await app.close();
  });

  test('ai preview: launch removes audit rows older than 90 days and keeps newer ones', async () => {
    const ud = tmp(), log = path.join(ud, 'ai-audit.jsonl');
    const row = days => JSON.stringify({ v: 1, ts: new Date(Date.now() - days * 86_400_000).toISOString(), app: '1.0.0', event: 'enabled' }) + '\n';
    const recent = row(89);
    fs.writeFileSync(log, row(91) + recent, { mode: 0o600 });
    const { app } = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1' } });
    assert.strictEqual(fs.readFileSync(log, 'utf8'), recent);
    await app.close();
  });

  test('ai preview: enable, accept, save and remove a key, turn off, clear while off', async () => {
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
    const log = path.join(ud, 'ai-audit.jsonl');
    fs.writeFileSync(log, '{"row":1}\n', { mode: 0o600 });
    assert.deepStrictEqual(await run(() => api.ai.clearLog()), { ok: true });
    assert.strictEqual(fs.readFileSync(log, 'utf8'), '');
    await app.close();
  });
};
