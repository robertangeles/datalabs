One file per feature area: `module.exports = test => { test('roundNN: what it proves', async () => { ... }); };`
Use `require('../helpers')` and `require('../fixtures')`. `node test/e2e.js <substring>` runs matching tests (under xvfb-run).

## E20: packaged Assistant smoke (Linux)

From a disposable checkout with Node 24, Bubblewrap, Xvfb, and xauth:

```sh
npm ci
npx --no-install install-electron --no
npx --no-install electron-builder --linux dir --publish never
bash test/ai-packaged.sh
```

Attach the smoke command's output to the QA ticket. Both tests must pass. The
first boots the unmodified packaged binary with a fresh profile and proves it
ignores the preview flag. The second boots that same `app.asar` with stock
Electron in private preview mode and verifies one explicitly approved request
and its visible reply. Both use a private X display and loopback-only network;
no installed app, live provider, key, or existing user profile is used.
