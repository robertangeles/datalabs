One file per feature area: `module.exports = test => { test('roundNN: what it proves', async () => { ... }); };`
Use `require('../helpers')` and `require('../fixtures')`. `node test/e2e.js <substring>` runs matching tests (under xvfb-run).
