// The main window cannot be sent elsewhere, cannot open windows or get permissions, and only index.html itself may call the IPC handlers; its CSP also pins base and form targets (security review L1: poc_nav.js, poc_csp.js).
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp } = require('../helpers');
const root = path.join(__dirname, '..', '..');

module.exports = test => {
  test('guards1: no navigation, no window.open, no permissions, and the IPC gate only answers index.html', async () => {
    const evil = path.join(tmp(), 'evil.html'); fs.writeFileSync(evil, '<html><body>evil</body></html>');
    const { app, page } = await launch(tmp()), url0 = page.url();
    // window.open: no window appears
    const opened = await page.evaluate(p => { const w = window.open('file://' + p); return w === null ? 'null' : 'window'; }, evil); await new Promise(r => setTimeout(r, 600));
    assert.strictEqual(opened, 'null', 'window.open is refused'); assert.strictEqual(app.windows().length, 1, 'no second window');
    // the page cannot be sent to another file (the poc re-attached the preload there and the gate said yes)
    await page.evaluate(p => { location.href = 'file://' + p; }, evil); await page.evaluate(p => { const a = document.createElement('a'); a.href = 'file://' + p; document.body.appendChild(a); a.click(); a.remove(); }, evil); await new Promise(r => setTimeout(r, 900));
    assert.strictEqual(page.url(), url0, 'the main window stayed on the app'); assert.strictEqual(await page.evaluate(() => typeof window.api + ' ' + typeof CMDS), 'object object');
    // the gate: a window that is somewhere else but has our preload is not answered
    const r = await app.evaluate(async ({ BrowserWindow }, [pre, f]) => { const w = new BrowserWindow({ show: false, webPreferences: { preload: pre, sandbox: true, contextIsolation: true, nodeIntegration: false } }); try { await w.loadFile(f); return await w.webContents.executeJavaScript("window.api.recents().then(x => 'answered', e => String(e.message))"); } finally { w.destroy(); } }, [path.join(root, 'preload.js'), evil]);
    assert.ok(/untrusted sender/.test(r), 'a page that is not index.html gets no answer: ' + r);
    assert.deepStrictEqual(await page.evaluate(() => window.api.recents()), [], 'index.html itself still does');
    // permissions: every request is denied (the default would grant notifications)
    assert.strictEqual(await page.evaluate(() => Notification.requestPermission()), 'denied');
    // the CSP pins what the policy's default-src does not cover; no eval in the main window, only the macro host has it
    const csp = await page.evaluate(() => document.querySelector('meta[http-equiv=Content-Security-Policy]').content);
    for (const d of ["base-uri 'none'", "form-action 'none'"]) assert.ok(csp.includes(d), d + ' in ' + csp); assert.ok(!/unsafe-eval/.test(csp), csp);
    const mh = fs.readFileSync(path.join(root, 'automation-host.html'), 'utf8'); assert.ok(/Content-Security-Policy[^>]*unsafe-eval/.test(mh) && /default-src 'none'/.test(mh), 'the macro host has its own policy');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
