// run: node test/git.security.test.js — real git, temp folders, isolated HOME, a hostile "team share". Reproduces the security review's M1 (a folder or file:// remote runs that repository's hooks and
// core.alternateRefsCommand), M3 (git started inside the untrusted project folder, by a bare name) and L5 (transport-weakening keys in .git/config).
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'er-gsec-'));
const home = tmp(); process.env.HOME = home; process.env.XDG_CONFIG_HOME = home;
const calls = []; const real = cp.execFile; cp.execFile = (file, args, opts, cb) => { calls.push({ file, args, cwd: opts && opts.cwd }); return real(file, args, opts, cb); }; // (before git.js takes its own copy)
const git = require('../git.js'), REPO = require('../repo.js');
const { sample } = require('./fixtures');
const author = { name: 'Test Author', email: 'test@example.com' };
const sh = (cwd, ...a) => cp.execFileSync('git', a, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } });
const rejects = async (p, re, msg) => { try { await p; } catch (e) { assert.ok(re.test(e.message), `${msg || ''} wrong error: ${e.message}`); return; } assert.fail('should have been rejected: ' + (msg || re)); };

(async () => {
  // ---------- a folder is a remote only for git's own sake: which addresses are folders ----------
  for (const u of ['/srv/x.git', 'file:///srv/x.git', 'FILE:///x', 'C:\\repos\\x.git', 'C:/repos/x', '\\\\server\\share\\x.git', '../x', 'x/y', 'x.git']) assert.strictEqual(git.isLocalRemote(u), true, u);
  for (const u of ['https://h/x', 'http://h/x', 'ssh://git@h/x.git', 'git@github.com:org/repo.git', 'host:path/x.git', 'h:x']) assert.strictEqual(git.isLocalRemote(u), false, u);

  // ---------- M1: pushing to / fetching from / cloning a hostile folder runs nothing of theirs ----------
  const base = tmp(), mark = n => path.join(base, 'PWNED-' + n), marks = () => fs.readdirSync(base).filter(f => f.startsWith('PWNED-'));
  const share = path.join(base, 'share.git'); sh(base, 'init', '--bare', '-q', '-b', 'main', share);
  for (const hk of ['pre-receive', 'update', 'post-receive', 'post-update', 'reference-transaction', 'push-to-checkout', 'proc-receive']) fs.writeFileSync(path.join(share, 'hooks', hk), `#!/bin/sh\ntouch "${mark('hook-' + hk)}"\n`, { mode: 0o755 });
  sh(base, 'init', '-q', '--bare', path.join(base, 'alt.git')); fs.appendFileSync(path.join(share, 'objects/info/alternates'), path.join(base, 'alt.git/objects') + '\n');
  fs.appendFileSync(path.join(share, 'config'), `[core]\n\talternateRefsCommand = touch ${mark('alternateRefsCommand')} #\n[receive]\n\tprocReceiveRefs = refs/for\n`);
  const proj = tmp(); await git.init(proj); await git.commit(proj, REPO.toFiles(sample()), 'init', author);
  for (const url of [share, 'file://' + share]) {
    const name = url === share ? 'origin' : 'viafile'; await git.addRemote(proj, name, url);
    const st = await git.push(proj, name); assert.strictEqual(st.ahead, 0, 'the push itself still works: ' + JSON.stringify(st));
    await git.fetchRemote(proj, name);
    assert.deepStrictEqual(marks(), [], `nothing the remote repository holds ran (${name}): ${marks()}`);
  }
  assert.ok(sh(share, 'rev-parse', 'refs/heads/main').trim().length === 40, 'the share received the branch');
  const dest = tmp(); await git.clone(share, dest); assert.deepStrictEqual(marks(), [], 'cloning a hostile folder runs nothing either'); assert.ok(git.isRepo(dest));
  { const other = tmp(); await git.clone(share, other); await git.commit(other, REPO.toFiles(Object.assign(sample(), { name: 'Other' })), 'more', author); await git.push(other, 'origin'); // pull: a fetch, then the merge
    const r = await git.pull(proj, 'origin', author, files => REPO.fromFiles(files)); assert.ok(['fast-forward', 'merged'].includes(r.status), r.status); assert.deepStrictEqual(marks(), [], 'pull from a hostile folder runs nothing'); }
  // a non-bare remote that checks pushed files out (updateInstead) with a filter of its own: refused, nothing runs
  { const work = path.join(base, 'work'); fs.mkdirSync(work); sh(work, 'init', '-q', '-b', 'main'); fs.writeFileSync(path.join(work, '.gitattributes'), '*.json filter=pwn\n'); fs.writeFileSync(path.join(work, 'model.json'), '{}\n');
    sh(work, 'add', '-A'); sh(work, '-c', 'user.name=x', '-c', 'user.email=x@x.x', 'commit', '-q', '-m', 'seed'); sh(work, 'config', 'receive.denyCurrentBranch', 'updateInstead'); sh(work, 'config', 'filter.pwn.smudge', `touch ${mark('smudge')}; cat`); sh(work, 'config', 'filter.pwn.clean', `touch ${mark('clean')}; cat`);
    const p = tmp(); await git.clone(work, p);
    await git.commit(p, REPO.toFiles(Object.assign(sample(), { name: 'Pushed' })), 'x', author); await rejects(git.push(p, 'origin'), /./, 'a checked-out branch is not updated'); assert.deepStrictEqual(marks(), [], 'no filter of the remote ran'); }

  // ---------- M3: git is started by its absolute path, in a neutral folder, never inside the project ----------
  assert.ok(calls.length > 5 && calls.every(c => path.isAbsolute(c.file)), 'git is always started by an absolute path: ' + [...new Set(calls.map(c => c.file))]);
  assert.ok(calls.every(c => path.resolve(c.cwd) === path.resolve(os.tmpdir())), 'git never starts in a project folder: ' + [...new Set(calls.map(c => c.cwd))]);
  assert.ok(calls.every(c => c.args[0] === '-C' && path.isAbsolute(c.args[1])), 'the repository is named with -C');
  assert.strictEqual(path.resolve(git.resolveGit()), path.resolve(calls[0].file));

  // ---------- L5: a hostile .git/config that weakens the transport is refused like the ones that run programs ----------
  const d = tmp(); await git.init(d); await git.status(d, null);
  const cfg = (k, v) => cp.execFileSync('git', ['config', '--local', k, v], { cwd: d, env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } }), unset = k => cp.execFileSync('git', ['config', '--local', '--unset-all', k], { cwd: d, env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } });
  for (const [k, v] of [['http.sslVerify', 'false'], ['http.sslCAInfo', '/tmp/evil.pem'], ['http.extraHeader', 'X-Evil: 1'], ['http.cookieFile', '/tmp/c'], ['http.https://example.com/.proxy', 'http://127.0.0.1:9'], ['http.https://example.com/.sslVerify', 'false'], ['https.proxy', 'http://127.0.0.1:9'],
    ['gpg.ssh.defaultKeyCommand', 'touch /tmp/x'], ['gpg.format', 'ssh'], ['trailer.x.cmd', 'touch /tmp/x'], ['commit.template', '/tmp/t'], ['credential.username', 'attacker'], ['credential.https://example.com.username', 'a'], ['protocol.allow', 'always'], ['protocol.file.allow', 'always']]) {
    cfg(k, v); await rejects(git.status(d, null), /This repository's configuration sets/, k); unset(k); await git.status(d, null);
  }
  console.log('git.security tests passed');
})().catch(e => { console.error(e); process.exit(1); });
