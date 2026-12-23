// run: node test/dev-deps.test.js — the build toolchain must not pull in a version of cross-spawn, tar or plist with a known critical/high advisory.
// Reads package-lock.json, so it checks every copy npm would install, nested ones included. The accepted moderates are listed in
// docs/SECURITY-EXCEPTIONS.md; this test also checks the overrides that fix the three above stay in package.json.
const assert = require('assert'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));

const parse = v => v.split('-')[0].split('.').map(Number);
const atLeast = (v, min) => { const a = parse(v), b = parse(min); for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]; return true; };
const copies = name => Object.entries(lock.packages).filter(([p]) => p === 'node_modules/' + name || p.endsWith('/node_modules/' + name)).map(([p, e]) => [p, e.version]);

// The first version clear of every advisory npm audit reported against the range we had (cross-spawn GHSA-ghv9-86vm-4v8m and others, fixed in 7.1.1;
// tar: the last advisory is fixed in 8.0.2; plist: GHSA-rwwr-mcmf-whxp, fixed in 5.0.1).
const floor = { 'cross-spawn': '7.1.1', tar: '8.0.2', plist: '5.0.1' };
for (const [name, min] of Object.entries(floor)) {
  const found = copies(name);
  assert.ok(found.length > 0, `${name} is no longer in the lockfile: drop its override and this check`);
  for (const [p, v] of found) assert.ok(atLeast(v, min), `${p} is ${v}, below ${min}`);
  assert.ok(pkg.overrides && pkg.overrides[name], `package.json overrides must pin ${name}`);
}

// npm audit's own "fix" for the moderates downgrades electron-builder to 25.1.0; the overrides must not do the same.
assert.ok(atLeast(lock.packages['node_modules/electron-builder'].version, '26.18.1'), 'electron-builder went below 26.18.1');

assert.strictEqual(pkg.engines && pkg.engines.node, '>=24 <25', 'package.json engines.node is Node 24');

// plist 5 breaks two macOS-only paths in the packaging tools (see docs/SECURITY-EXCEPTIONS.md). This app has no macOS build: fail here the day
// one is configured, so the override is looked at again before a mac packaging run reaches that code.
assert.ok(!pkg.build.mac && !pkg.build.dmg && !pkg.build.mas, 'a macOS build needs plist code that the plist 5 override breaks');

// tar 8 is a new API past the ^7 that app-builder-lib and node-gyp ask for. app-builder-lib's two calls still work: `await create({ file, cwd,
// portable, prefix }, files)` (archive.js) and `await extract({ file, cwd, strip: 1 })` (electronGet.js); checked below. node-gyp's download
// path pipes into `extract({ strip, cwd })` as a stream, which tar 8 does not support. node-gyp only runs to rebuild a native module, and this
// app has none: fail here the day one is added, so the override is looked at again before a packaging run reaches that code.
{
  const lockPaths = Object.keys(lock.packages).filter(p => p.startsWith('node_modules/') && !p.includes('/node-gyp'));
  const native = lockPaths.filter(p => fs.existsSync(path.join(root, p, 'binding.gyp')));
  assert.deepStrictEqual(native, [], 'a native module needs node-gyp, which breaks with the tar 8 override: ' + native.join(', '));
}

(async () => {
  const tar = require(require.resolve('tar', { paths: [path.dirname(require.resolve('app-builder-lib/package.json'))] }));
  const os = require('os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'devdeps-'));
  try {
    fs.mkdirSync(path.join(tmp, 'src', 'sub'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'src', 'sub', 'a.txt'), 'hello');
    await tar.create({ file: path.join(tmp, 'x.tar'), portable: true, cwd: path.join(tmp, 'src'), prefix: 'top' }, ['.']);
    fs.mkdirSync(path.join(tmp, 'out'));
    await tar.extract({ file: path.join(tmp, 'x.tar'), cwd: path.join(tmp, 'out'), strip: 1 });
    assert.strictEqual(fs.readFileSync(path.join(tmp, 'out', 'sub', 'a.txt'), 'utf8'), 'hello');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  console.log('dev-deps ok');
})().catch(e => { console.error(e); process.exit(1); });
