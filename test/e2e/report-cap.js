// main.js report:write keeps its 200 MB size cap, and still writes an empty file (the modify script of a flag-only comparison is 0 bytes).
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp } = require('../helpers');

module.exports = test => {
  test('reportcap1: report:write refuses more than 200 MB and writes a 0-byte file', async () => {
    const { app, page } = await launch(tmp(), { msgbox: [0] }), out = tmp(); // (0: Save, the native question about a typed folder)
    const big = await page.evaluate(async dir => { const b = 'A'.repeat(70 * 1024 * 1024); return window.api.reportWrite({ dir, files: [{ path: 'a.bin', b64: b }, { path: 'b.bin', b64: b }, { path: 'c.bin', b64: b }] }); }, path.join(out, 'big'));
    assert.deepStrictEqual(big, { error: 'The report is too large.' });
    assert.ok(!fs.existsSync(path.join(out, 'big')), 'nothing was written');
    const empty = await page.evaluate(dir => window.api.reportWrite({ dir, files: [{ path: 'modify.sql', text: '' }] }), path.join(out, 'empty'));
    assert.ok(!empty.error, JSON.stringify(empty));
    assert.strictEqual(fs.statSync(path.join(out, 'empty', 'modify.sql')).size, 0);
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
