// No page of this app may resolve a host: main.js sets host-resolver-rules `MAP * ~NOTFOUND`, so a window cannot reach even a server on this computer (a way out for data otherwise). Electron 44 changed how app.commandLine
// switches reach child processes, so this checks the rule is still in force where the network is: a window with no CSP of its own is sent to a local server and must not get there.
const assert = require('assert'), http = require('http');
const { launch, stub, tmp } = require('../helpers');

module.exports = test => {
  test('nodns1: a window cannot reach a server on this computer (the host resolver rule is in force)', async () => {
    const hits = []; const srv = http.createServer((req, res) => { hits.push(req.url); res.writeHead(200, { 'content-type': 'text/html' }); res.end('<title>x</title>'); });
    await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port;
    const { app } = await launch(tmp());
    for (const host of ['127.0.0.1', 'localhost']) {
      const r = await app.evaluate(async ({ BrowserWindow }, url) => { const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } }); try { await w.loadURL(url); return 'loaded'; } catch (e) { return String(e.message).split(' ')[0]; } finally { w.destroy(); } }, `http://${host}:${port}/`);
      assert.strictEqual(r, 'ERR_NAME_NOT_RESOLVED', `${host}: ${r}`);
    }
    assert.deepStrictEqual(hits, [], 'the server never saw a request');
    srv.close(); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
