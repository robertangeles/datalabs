# Security exceptions

Known advisories we accept for now, with the reason and the condition for looking at each one again. The CI audit gate fails on high and critical findings only, so the items below are accepted rather than missed. Recorded 2026-12-18.

## Fixed by overrides (package.json `overrides`)

| Package | Was | Now | Advisories |
|---|---|---|---|
| cross-spawn (via eslint, builder-util, @malept/cross-spawn-promise) | 7.0.6 | 7.1.2 | critical GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f |
| js-yaml (via app-builder-lib, builder-util, dmg-builder) | 4.3.2 | 4.3.3 | high GHSA-2xrw-5p2q-h55j; remove the override when all three parents require 4.3.3 or later |
| tar (via app-builder-lib, node-gyp) | 7.5.23 | 8.1.9 | high: the symlink/PAX escape and DoS family, all fixed only in 8.x (the last in 8.0.2) |
| plist (via app-builder-lib, @electron/osx-sign, @electron/universal) | 3.1.0 | 5.2.2 | high GHSA-rwwr-mcmf-whxp (uncontrolled recursion in the binary parser), fixed in 5.0.1 |

tar 8 has a new API. It is a major version past the `^7` that app-builder-lib and node-gyp ask for.
- **app-builder-lib still works.** Its two calls are `await create({ file, ... })` and `await extract({ file, cwd, strip })`. `test/dev-deps.test.js` runs both, and `npm run dist:linux` builds the AppImage and the deb.
- **node-gyp's download path doesn't work with tar 8.** It pipes into `extract()` as a stream. node-gyp only runs to rebuild a native module, and this app has none. `test/dev-deps.test.js` fails as soon as a module with a `binding.gyp` is added.

plist 5 is past the `^3` that the packaging tools ask for, and it breaks two macOS-only paths in them.
- **What breaks:** compiling a macOS `.icon` file when `actool` prints a warning before its XML, and signing with an entitlements file that starts with a BOM.
- **Why that is acceptable:** there is no macOS build. The Linux and Windows builds use neither path. `test/dev-deps.test.js` fails as soon as a `mac`, `dmg` or `mas` build is configured.
- **Before adding a macOS build:** drop this override or move to an electron-builder that supports plist 5 (electron-userland/electron-builder#10804).

**Remove the overrides** when electron-builder (app-builder-lib) and node-gyp depend on a fixed tar themselves, app-builder-lib, @electron/osx-sign and @electron/universal depend on plist 5.0.1 or later, and eslint and builder-util depend on cross-spawn 7.1.1 or later. `test/dev-deps.test.js` checks every copy in `package-lock.json` either way.

## Accepted: 12 moderate, all in the electron-builder chain

The chain is electron-builder 26.18.1, then app-builder-lib, then the packages below. npm audit reports `fixAvailable` only as a downgrade of electron-builder to 25.1.0, a major-version step back for the whole release toolchain, and untested here. Do not run `npm audit fix --force`, because that is the downgrade it applies.

| Package | Advisory / reason flagged |
|---|---|
| electron-builder | parent of the chain (range up to 27.0.0-alpha.15) |
| app-builder-lib | depends on the packages below |
| dmg-builder | macOS packaging, same chain |
| electron-builder-squirrel-windows | Windows packaging, same chain |
| electron-winstaller | Windows packaging (depends on `temp`) |
| @electron/asar | depends on vulnerable glob/minimatch |
| @electron/universal | macOS universal builds, same chain |
| glob | GHSA-c6wh-w8c3-cv3g (ReDoS) |
| minimatch | GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4 (ReDoS) |
| rimraf | depends on vulnerable glob |
| semver | GHSA-rfgr-cjwv-66j6 (ReDoS) |
| temp | depends on vulnerable rimraf |

- **Why we accept them:** these are build and packaging tools only. None of them is in `dependencies`, none goes into the asar, and none reaches a user's machine (`npm audit --omit=dev` reports 0). The inputs they see are our own build config, file globs and paths, not untrusted data.
- **Who is exposed:** developer machines and the CI runners that package the app.
- **When to revisit:** when electron-builder releases a version above 27.0.0-alpha.15 that clears the chain, upgrade it and remove this section. If one of these packages gets a fixed release that its parent's semver range accepts, add an override for it here. If any of them becomes high or critical, the CI gate fails and the exception has to be reviewed again.

## Accepted until reader isolation lands: a driver parser hang freezes the app

Until the live database readers run in a worker (fix list item 10), any parser-level hang in any of the five database drivers freezes the whole app, and keeping each driver on a version without a known hang (for example tedious 20.6.0, GHSA-wwm4-gmj2-446j) is the only protection. As of `main`, that mitigation is staying on fixed driver versions: the `advisories` check reads the repository advisories of all six runtime dependencies, and only two (mysql2 and tedious) have published any. The readers run in the Electron main process (`main.js` `LIVE_READERS`), so the row cap, the request timeout, cancel and close cannot run during such a hang. Exposure: a hostile or compromised database server the user connects to, or an impersonated one when "No encryption" or skip-verification is ticked. Remove this section when item 10 merges. Recorded 2026-12-18; review by 2027-01-31.
