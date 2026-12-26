One file per feature area: `module.exports = test => { test('roundNN: what it proves', async () => { ... }); };`
Use `require('../helpers')` and `require('../fixtures')`. `node test/e2e.js <substring>` runs matching tests (under xvfb-run).

## DR-9 / T-9b: XSD is export-only

Run `xvfb-run -a node test/e2e.js 'AI XSD boundary'` and attach the output.
`xsd.js` exposes generation helpers, not a parser: `xsd-wizard.js` sends
`XSD.generate` output to `file:export`. There is no XSD choice under Import
File. Forcing well-formed XSD through the native Open and JSON import pickers
hits `JSON.parse` in `loadModelFile` and `importModelJsonText`, respectively.
Both reject the entire file before any text can land in the model. The test
lists the rejected markers and verifies the unchanged control model's exact
Assistant preview with description sharing off and on, without sending.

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
