// run: node test/fuses.test.js — the afterPack hook flips the fuses of a copy of the stock Electron binary (security review L4). Packaged builds only; the stock electron the other tests run stays as it is.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const { getCurrentFuseWire, FuseV1Options: O, FuseState } = require('@electron/fuses');
const hook = require('../afterpack-fuses.js').default;

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'er-fuses-')), exe = path.join(dir, 'archos-datalabs');
  fs.copyFileSync(path.join(path.dirname(require.resolve('electron')), 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron'), exe); fs.chmodSync(exe, 0o755);
  const before = await getCurrentFuseWire(exe);
  assert.strictEqual(before[O.RunAsNode], FuseState.ENABLE, 'the stock binary lets ELECTRON_RUN_AS_NODE through'); assert.strictEqual(before[O.EnableNodeCliInspectArguments], FuseState.ENABLE);
  await hook({ electronPlatformName: process.platform === 'win32' ? 'win32' : 'linux', appOutDir: dir, arch: 1, packager: { appInfo: { productFilename: 'archos-datalabs' }, executableName: 'archos-datalabs' } });
  const after = await getCurrentFuseWire(exe);
  for (const k of ['RunAsNode', 'EnableNodeOptionsEnvironmentVariable', 'EnableNodeCliInspectArguments']) assert.strictEqual(after[O[k]], FuseState.DISABLE, k);
  for (const k of ['OnlyLoadAppFromAsar', 'EnableEmbeddedAsarIntegrityValidation']) assert.strictEqual(after[O[k]], FuseState.ENABLE, k);
  for (const k of ['EnableCookieEncryption', 'GrantFileProtocolExtraPrivileges']) assert.strictEqual(after[O[k]], before[O[k]], k + ' is left as it was (the page is file://)');
  fs.rmSync(dir, { recursive: true, force: true }); console.log('fuses tests passed');
})().catch(e => { console.error(e); process.exit(1); });
