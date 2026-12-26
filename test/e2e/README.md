One file per feature area: `module.exports = test => { test('roundNN: what it proves', async () => { ... }); };`
Use `require('../helpers')` and `require('../fixtures')`. `node test/e2e.js <substring>` runs matching tests (under xvfb-run).

## E19: 90-entity Assistant startup comparison (Linux)

From a disposable clone (not a linked worktree) with Node 24, Git, Bubblewrap,
Xvfb and xauth:

```sh
npm ci
npx --no-install install-electron --no
bash test/assistant-startup.sh
```

Attach stdout to the QA ticket. The same source build opens the same synthetic
project at launch in both modes, each with a new profile. Only
`ARCHOS_AI_PREVIEW` changes; Assistant stays off in settings and no provider runs.
The preview sample waits for the injected UI as well as the drawn model. This
measures end-to-end startup with the preview code loaded, not model inference.
Run on a quiet machine: the harness warms both modes and alternates pair order,
but the wall-clock readings include Electron, Git project open and observation
latency. Compare the paired median and spread to E19's 25–71 ms estimate; it is
not a pass/fail limit and this diagnostic is not part of CI.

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
