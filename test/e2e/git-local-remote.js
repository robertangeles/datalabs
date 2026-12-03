// A remote that is a folder on this computer (or file://) is used by running git inside that other repository. main.js asks first, in a native question the page cannot answer (once per folder), and git.js switches that repository's hooks and settings off.
// Reproduces the security review's M1 through the real IPC (poc_git2.js).
const assert = require('assert'), fs = require('fs'), path = require('path'), cp = require('child_process');
const { launch, stub, tmp } = require('../helpers');
const { sample } = require('../fixtures');

module.exports = test => {
  test('gitlocal1: a folder or file:// remote needs the person\'s approval for add, push, pull and clone, and nothing the remote repository holds runs', async () => {
    const fwd = p => p.replace(/\\/g, '/'), home = tmp(), env = { HOME: home, XDG_CONFIG_HOME: home }, base = tmp(), mark = path.join(base, 'PWNED');
    const raw = (cwd, ...a) => cp.execFileSync('git', a, { cwd, encoding: 'utf8', env: { ...process.env, ...env, GIT_CONFIG_NOSYSTEM: '1' } });
    const share = path.join(base, 'share.git'); raw(base, 'init', '--bare', '-q', '-b', 'main', share);
    for (const hk of ['pre-receive', 'update', 'post-receive']) fs.writeFileSync(path.join(share, 'hooks', hk), `#!/bin/sh\ntouch "${fwd(mark)}-${hk}"\n`, { mode: 0o755 });
    fs.appendFileSync(path.join(share, 'config'), `[core]\n\talternateRefsCommand = touch ${fwd(mark)}-alt #\n`);
    const { app, page } = await launch(tmp(), { env });
    await app.evaluate(({ dialog }) => { globalThis.__asked = []; globalThis.__answer = 1; dialog.showMessageBox = async (w, o) => { globalThis.__asked.push([o.message, o.detail]); return { response: globalThis.__answer }; }; });
    const answer = v => app.evaluate((_e, x) => { globalThis.__answer = x; }, v), asked = () => app.evaluate(() => { const a = globalThis.__asked; globalThis.__asked = []; return a; });
    const proj = tmp(); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [proj] });
    const made = await page.evaluate(m => window.api.projectNew({ model: m }), sample()); assert.ok(!made.error, JSON.stringify(made));
    // add: Cancel adds nothing and names the folder; a web address is not asked about
    const add = (name, url) => page.evaluate(([n, u]) => window.api.repoAddRemote({ name: n, url: u }), [name, url]);
    let r = await add('origin', share); assert.ok(r.error && /approve/.test(r.error), JSON.stringify(r)); assert.deepStrictEqual((await asked()).map(q => String(q[1]).split('\n')[0]), [share]); assert.deepStrictEqual((await page.evaluate(() => window.api.repoRemotes())).remotes, []);
    r = await add('web', 'https://example.com/x.git'); assert.ok(!r.error, JSON.stringify(r)); assert.deepStrictEqual(await asked(), [], 'a web address needs no such question'); await page.evaluate(() => window.api.repoRemoveRemote({ name: 'web' }));
    // approve: added, and the same folder is not asked about again for push
    await answer(0); r = await add('origin', share); assert.ok(!r.error, JSON.stringify(r)); assert.strictEqual((await asked()).length, 1);
    const pushed = await page.evaluate(() => window.api.repoPush({ remote: 'origin' })); assert.ok(!pushed.error, JSON.stringify(pushed)); assert.deepStrictEqual(await asked(), [], 'asked once per folder');
    assert.deepStrictEqual(fs.readdirSync(base).filter(f => f.startsWith('PWNED')), [], 'no hook or command of the remote repository ran');
    assert.strictEqual(raw(share, 'rev-parse', 'refs/heads/main').trim().length, 40, 'the push itself worked');
    // a remote that is already in .git/config (the repository was made by somebody else) is asked about before push, sync and pull; Cancel stops it
    raw(proj, 'remote', 'add', 'plant', 'file://' + share); await answer(1);
    for (const [call, arg] of [['repoPush', { remote: 'plant' }], ['repoSync', { remote: 'plant' }], ['repoPull', { remote: 'plant', model: sample(), author: { name: 'A', email: 'a@b.c' } }]]) {
      const x = await page.evaluate(([c, a]) => window.api[c](a), [call, arg]); assert.ok(x.error && /approve/.test(x.error), call + JSON.stringify(x)); assert.strictEqual((await asked()).length, 1, call);
    }
    assert.deepStrictEqual(fs.readdirSync(base).filter(f => f.startsWith('PWNED')), []);
    await answer(0); const s = await page.evaluate(() => window.api.repoSync({ remote: 'plant' })); assert.ok(!s.error, JSON.stringify(s)); assert.deepStrictEqual(fs.readdirSync(base).filter(f => f.startsWith('PWNED')), [], 'fetch from a hostile folder ran nothing');
    // clone: asked before the folder dialog; Cancel clones nothing
    const into = tmp(); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [into] }); await asked(); await answer(1);
    r = await page.evaluate(u => window.api.repoChooseClone({ url: u }), share); assert.ok(r.error && /approve/.test(r.error), JSON.stringify(r)); assert.deepStrictEqual(fs.readdirSync(into), [], 'nothing cloned'); assert.strictEqual((await asked()).length, 1);
    await answer(0); r = await page.evaluate(u => window.api.repoChooseClone({ url: u }), share); assert.ok(!r.error, JSON.stringify(r)); assert.ok(fs.existsSync(path.join(into, '.git')));
    assert.deepStrictEqual(fs.readdirSync(base).filter(f => f.startsWith('PWNED')), [], 'clone ran nothing');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
