// node test/win/keyring.js: the real OS key store (Windows DPAPI through Electron's safeStorage) in this app's main process (the source tree on the stock Electron: the installed build turns the Node inspector off, so Playwright cannot attach to it): encrypt in one run, decrypt in a second run of the app, wrong data fails.
const { _electron } = require('playwright-core'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '..', '..'), ud = fs.mkdtempSync(path.join(os.tmpdir(), 'er-kr-')), file = path.join(ud, 'blob.txt');
const run = async fn => { const app = await _electron.launch({ args: [root, '--disable-gpu'], env: { ...process.env, ER_USER_DATA: ud } }); try { await app.firstWindow(); return await fn(app); } finally { await app.close().catch(() => {}); } };
(async () => {
  const a = await run(app => app.evaluate(async ({ safeStorage }) => ({ avail: await safeStorage.isAsyncEncryptionAvailable(), backend: safeStorage.getSelectedStorageBackend?.() ?? 'n/a', enc: (await safeStorage.encryptStringAsync('s3cret-Pw!')).toString('base64') })));
  assert.ok(a.avail, 'the OS key store is available'); assert.ok(a.enc && !Buffer.from(a.enc, 'base64').toString('latin1').includes('s3cret-Pw!'), 'the stored bytes do not contain the password');
  fs.writeFileSync(file, a.enc);
  const b = await run(app => app.evaluate(async ({ safeStorage }, enc) => { const ok = (await safeStorage.decryptStringAsync(Buffer.from(enc, 'base64'))).result; let bad = null; try { bad = (await safeStorage.decryptStringAsync(Buffer.from('AAAA', 'base64'))).result; } catch { bad = 'threw'; } return { ok, bad }; }, fs.readFileSync(file, 'utf8')));
  assert.strictEqual(b.ok, 's3cret-Pw!', 'a second run of the app decrypts what the first one stored'); assert.notStrictEqual(b.bad, 's3cret-Pw!');
  console.log(`keyring ok (backend ${a.backend}); second run decrypted: yes`);
})().catch(e => { console.error(e.stack || e); process.exit(1); });
