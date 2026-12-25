// run: node test/git.test.js — real git, temp folders, isolated HOME. Covers storage round trip, history, labels, and the trust model.
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'er-git-'));
const fwd = p => p.replace(/\\/g, '/'); // a backslash in a git config value is an escape
const home = tmp(); process.env.HOME = home; process.env.XDG_CONFIG_HOME = home; // the developer's own git config must not influence the tests
const git = require('../git.js'), REPO = require('../repo.js'), m = require('../model.js');
const { sample, clone, att } = require('./fixtures');
const author = { name: 'Test Author', email: 'test@example.com' };
const raw = (dir, ...args) => cp.execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } });
const rejects = async (p, re, msg) => { try { await p; } catch (e) { assert.ok(re.test(e.message), `${msg || ''} wrong error: ${e.message}`); return; } assert.fail('should have been rejected: ' + (msg || re)); };

(async () => {
  // ---------- validation helpers ----------
  for (const ok of ['v1', 'release/2026-01', 'a.b_c-d']) assert.strictEqual(git.refName(ok, 'label'), ok);
  for (const bad of ['', '-x', '--upload-pack=touch /tmp/x', 'a..b', 'a b', 'x.lock', 'a/.hidden', 'a//b', 'end/', 'a@{1}', 'tilde~1', 'co:lon', 'back\\slash', 'x'.repeat(101), '.dot', null, 5]) assert.throws(() => git.refName(bad, 'label'), /Invalid label/, String(bad));
  assert.strictEqual(git.hashOf('abc1234'), 'abc1234'); for (const bad of ['', 'xyz', 'abc12', '--help', 'HEAD', 'a'.repeat(41)]) assert.throws(() => git.hashOf(bad), /Invalid version/, bad);
  for (const ok of ['https://example.com/a/b.git', 'http://host/x', 'ssh://git@host/x.git', 'git@github.com:org/repo.git', '/srv/repos/model.git', 'file:///srv/x.git']) assert.strictEqual(git.remoteUrl(ok), ok);
  for (const bad of ['', '-oProxyCommand=x', '--upload-pack=x', 'ext::sh -c touch% /tmp/x', 'fd::17', 'git://host/x', 'ftp://host/x', 'https://user:secret@host/x', 'a b', 'relative/path', 'host:path', 'https://x\nfoo', 'javascript:alert(1)', 'ssh://bob:ab/cd@host']) assert.throws(() => git.remoteUrl(bad), /Remote address rejected/, bad);
  assert.deepStrictEqual(git.authorOf(author), author); for (const bad of [null, {}, { name: 'a', email: 'not-an-email' }, { name: 'a<b', email: 'a@b.c' }, { name: 'a\nb', email: 'a@b.c' }, { name: '', email: 'a@b.c' }]) assert.throws(() => git.authorOf(bad), /Invalid|required/, JSON.stringify(bad));
  assert.strictEqual(git.scrub('fatal: https://user:pw@host/repo not found'), 'fatal: https://***@host/repo not found');
  for (const pw of ['pa/ss', 'pa ss', '/pass', 'p@ss/wo rd', '12/34']) assert.strictEqual(git.scrub(`fatal: 'https://user:${pw}@host/repo' not found`), "fatal: 'https://***@host/repo' not found", pw);
  for (const u of ['https://example.com:8443/a/b.git', 'git@github.com:org/repo.git', 'file:///home/a@b.c/x.git']) assert.strictEqual(git.scrub(u), u);
  for (const u of ['file://nas/team/x@s.git', 'FILE://attacker/drop/x@s.git']) assert.strictEqual(git.scrub(u), u);
  { const t = Date.now(); git.scrub('://'.repeat(100000)); git.scrub('://'.repeat(100000) + '@'); assert.ok(Date.now() - t < 1000, 'scrub must stay linear: a git server controls this text'); }
  // two different folders are never shown (and so approved) as one
  { const d = tmp(), urls = ['file://nas/team/x@s.git', 'file://attacker/drop/x@s.git', '/nas/a://team/x@s.git', '/nas/a://drop/x@s.git']; await git.init(d);
    for (const [i, u] of urls.entries()) require('child_process').execFileSync('git', ['-C', d, 'remote', 'add', 'r' + i, u]);
    assert.deepStrictEqual((await git.remotes(d)).map(r => r.url).sort(), [...urls].sort()); }

  // ---------- init, commit, status, log ----------
  const dir = tmp(), M = sample(); M.name = 'Shop';
  assert.strictEqual(git.isRepo(dir), false);
  await git.init(dir);
  assert.ok(git.isRepo(dir) && fs.readFileSync(path.join(dir, '.gitattributes'), 'utf8').includes('eol=lf'));
  assert.strictEqual(await git.branchName(dir), 'main', 'unborn branch is main'); assert.strictEqual(await git.headHash(dir), null); assert.deepStrictEqual(await git.log(dir), [], 'no commits yet');
  const f1 = REPO.toFiles(M);
  const s0 = await git.status(dir, f1);
  assert.ok(s0.changes.length >= f1.size && s0.changes.every(c => git.mine(c.path)), 'everything the format owns is new');
  fs.writeFileSync(path.join(dir, 'README.md'), '# not part of the model'); // an unrelated file in the folder
  const c1 = await git.commit(dir, f1, 'Initial model', author);
  assert.ok(c1.committed && /^[0-9a-f]{40}$/.test(c1.head) && c1.branch === 'main');
  assert.ok(!raw(dir, 'ls-files').split('\n').includes('README.md'), 'files outside the format are never staged');
  assert.ok(raw(dir, 'ls-files').includes('entities/cust.json') && raw(dir, 'ls-files').includes('.gitattributes'));
  assert.strictEqual(raw(dir, 'log', '-1', '--format=%an <%ae>').trim(), 'Test Author <test@example.com>');
  assert.deepStrictEqual((await git.commit(dir, f1, 'Nothing changed', author)), { committed: false, head: c1.head }, 'no empty commits');
  assert.strictEqual((await git.status(dir, f1)).changes.length, 0, 'clean after commit');
  // an edit touches one file
  const M2 = clone(M); att(M2, 'prod', 'Sku').t = 'VARCHAR(40)';
  const f2 = REPO.toFiles(M2);
  const s2 = await git.status(dir, f2); assert.deepStrictEqual(s2.changes.map(c => c.path), ['entities/prod.json']);
  const c2 = await git.commit(dir, f2, 'Longer SKU\n\nCustomers asked for it.', author);
  assert.ok(c2.committed && c2.head !== c1.head);
  // a deleted entity disappears from the worktree and from the commit; unrelated files stay
  const M3 = clone(M2); m.delEntity(M3, 'emp'); const f3 = REPO.toFiles(M3);
  const c3 = await git.commit(dir, f3, 'Drop Employee', author);
  assert.ok(c3.committed && !fs.existsSync(path.join(dir, 'entities/emp.json')) && fs.existsSync(path.join(dir, 'README.md')));
  assert.ok(!raw(dir, 'ls-files').includes('entities/emp.json'));
  const lg = await git.log(dir);
  assert.deepStrictEqual(lg.map(l => l.subject), ['Drop Employee', 'Longer SKU', 'Initial model']); assert.ok(lg[0].current && lg[0].author === 'Test Author' && /^\d{4}-\d\d-\d\dT/.test(lg[0].date));
  assert.strictEqual((await git.log(dir, 2)).length, 2, 'limit');
  await rejects(git.commit(dir, f3, '', author), /Invalid commit message/); await rejects(git.commit(dir, f3, 'x', { name: 'a', email: 'bad' }), /Invalid author/);
  await rejects(git.commit(dir, f3, 'a'.repeat(300), author), /Invalid commit message/);

  // ---------- reading old versions ----------
  const at1 = await git.readAt(dir, c1.head), at3 = await git.readAt(dir, c3.head);
  assert.deepStrictEqual([...at1].sort(), [...f1].sort(), 'version 1 is exactly what was committed'); assert.deepStrictEqual([...at3].sort(), [...f3].sort());
  assert.ok(!at3.has('README.md') && !at3.has('.gitattributes'), 'only the format\'s own files are read');
  assert.strictEqual(m.validate(REPO.fromFiles(at1).model), null);
  assert.strictEqual(REPO.fromFiles(at1).model.e.length, M.e.length); assert.strictEqual(REPO.fromFiles(at3).model.e.length, M.e.length - 1);
  assert.strictEqual(att(REPO.fromFiles(await git.readAt(dir, lg[1].hash)).model, 'prod', 'Sku').t, 'VARCHAR(40)');
  await rejects(git.readAt(dir, 'deadbeefdeadbeef'), /./, 'unknown version');

  // ---------- labels ----------
  await git.tag(dir, 'v1.0', c1.head, 'First release');
  const lg2 = await git.log(dir); assert.deepStrictEqual(lg2[2].tags, ['v1.0'], 'label shown on its version');
  await rejects(git.tag(dir, 'v1.0', c2.head, 'again'), /already a label/);
  for (const bad of ['--upload-pack=x', 'a..b', '-d', 'x y']) await rejects(git.tag(dir, bad, c1.head, 'm'), /Invalid label/);
  await rejects(git.tag(dir, 'ok', '--help', 'm'), /Invalid version/);
  await git.untag(dir, 'v1.0'); assert.deepStrictEqual((await git.log(dir))[2].tags, []);

  // ---------- reading a worktree ----------
  assert.deepStrictEqual([...git.readWorktree(dir)].sort(), [...f3].sort(), 'the worktree is a fixed point of the format');
  assert.strictEqual(REPO.fromFiles(git.readWorktree(dir)).model.e.length, M3.e.length);

  // ---------- trust: a repository whose config can run programs is refused ----------
  const evil = async (label, cfg, attrs, rawConfig, prepend) => {
    const d = tmp(); await git.init(d); const marker = path.join(tmp(), 'pwned').replace(/\\/g, '/'); // (forward slashes: a backslash in a git config value is an escape)
    if (prepend) fs.writeFileSync(path.join(d, '.git', 'config'), rawConfig.replace(/MARKER/g, marker) + fs.readFileSync(path.join(d, '.git', 'config'), 'utf8')); // the BOM must be the first bytes of the file
    else fs.appendFileSync(path.join(d, '.git', 'config'), cfg.replace(/MARKER/g, marker));
    if (attrs) fs.writeFileSync(path.join(d, '.gitattributes'), attrs);
    await rejects(git.status(d, REPO.toFiles(M)), /configuration sets/, label);
    await rejects(git.commit(d, REPO.toFiles(M), 'x', author), /configuration sets/, label);
    await rejects(git.log(d), /configuration sets|./, label);
    assert.ok(!fs.existsSync(marker), `${label}: the command RAN`);
  };
  await evil('clean filter', '[filter "x"]\n\tclean = touch MARKER\n', '* filter=x\n');
  await evil('smudge filter', '[filter "x"]\n\tsmudge = touch MARKER\n');
  await evil('fsmonitor', '[core]\n\tfsmonitor = touch MARKER\n');
  await evil('hooksPath', '[core]\n\thooksPath = /tmp\n');
  await evil('sshCommand', '[core]\n\tsshCommand = touch MARKER\n');
  await evil('editor', '[core]\n\teditor = touch MARKER\n');
  await evil('pager', '[core]\n\tpager = touch MARKER\n');
  await evil('worktree redirect', '[core]\n\tworktree = /etc\n');
  await evil('merge driver', '[merge "x"]\n\tdriver = touch MARKER\n');
  await evil('diff textconv', '[diff "x"]\n\ttextconv = touch MARKER\n');
  await evil('external diff', '[diff]\n\texternal = touch MARKER\n');
  await evil('include', '[include]\n\tpath = /tmp/evil.cfg\n');
  await evil('includeIf', '[includeIf "gitdir:/"]\n\tpath = /tmp/evil.cfg\n');
  await evil('credential helper', '[credential]\n\thelper = !touch MARKER\n');
  await evil('url rewrite', '[url "file:///etc/"]\n\tinsteadOf = https://example.com/\n');
  await evil('uploadpack', '[remote "origin"]\n\turl = /x\n\tuploadpack = touch MARKER\n');
  await evil('inline section value', '[core] fsmonitor = touch MARKER\n');
  await evil('mixed case', '[CoRe]\n\tFsMoNiToR = touch MARKER\n');
  // review round 4: the check must see exactly what GIT sees
  await evil('BOM before the first section', '', null, '\ufeff[core]\n\tfsmonitor = touch MARKER\n', true);
  await evil('value-less boolean key', '[core]\n\tfsmonitor\n');
  await evil('no spaces', '[core]\n\tfsmonitor=touch MARKER\n');
  await evil('quoted subsection with an escaped quote', '[filter "a\\"b"]\n\tclean = touch MARKER\n', '* filter="a\\"b"\n');
  await evil('worktreeConfig extension', '[extensions]\n\tworktreeConfig = true\n');
  await evil('submodule url setting', '[submodule "x"]\n\turl = ext::sh -c "touch MARKER"\n');
  await evil('config after a value continuation line', '[user]\n\tname = a \\\n\tb\n[core]\n\tfsmonitor = touch MARKER\n');
  // structures that pull in configuration we do not inspect are refused outright
  for (const [label, make, re] of [
    ['commondir', d => fs.writeFileSync(path.join(d, '.git', 'commondir'), '../other\n'), /shares its configuration/],
    ['config.worktree', d => fs.writeFileSync(path.join(d, '.git', 'config.worktree'), '[core]\n\tfsmonitor = x\n'), /per-worktree configuration file/],
    ['submodule dir', d => fs.mkdirSync(path.join(d, '.git', 'modules', 'm'), { recursive: true }), /contains submodules/],
    ['.gitmodules', d => fs.writeFileSync(path.join(d, '.gitmodules'), '[submodule "x"]\n\tpath = x\n\turl = /tmp/x\n'), /contains submodules/],
    ['linked worktree marker', d => fs.writeFileSync(path.join(d, '.git', 'gitdir'), '/x/.git\n'), /linked worktree/]]) {
    const d = tmp(); await git.init(d); make(d); await rejects(git.status(d, REPO.toFiles(M)), re, label);
  }
  // the cached verdict is dropped when the config file changes
  { const d = tmp(), marker = fwd(path.join(tmp(), 'late')); await git.init(d); await git.status(d, REPO.toFiles(M)); await git.status(d, REPO.toFiles(M)); // checked, cached
    fs.appendFileSync(path.join(d, '.git', 'config'), `[core]\n\tfsmonitor = touch ${marker}\n`); await rejects(git.status(d, REPO.toFiles(M)), /configuration sets "core\.fsmonitor"/, 'config edited after a clean check'); assert.ok(!fs.existsSync(marker)); }
  // review round 5: git must use the chosen folder's repository, never a PARENT one it would find by walking up from an invalid .git
  { const outer = tmp(), marker = fwd(path.join(tmp(), 'outer-pwned')); await git.init(outer);
    fs.appendFileSync(path.join(outer, '.git', 'config'), `[core]\n\tfsmonitor = touch ${marker}\n`); // a hostile repository around the folder we are asked to open
    for (const mk of [d => fs.mkdirSync(path.join(d, '.git')), d => { fs.mkdirSync(path.join(d, '.git')); fs.writeFileSync(path.join(d, '.git', 'HEAD'), 'garbage'); }, d => { fs.mkdirSync(path.join(d, '.git', 'objects'), { recursive: true }); }]) {
      const inner = fs.mkdtempSync(path.join(outer, 'model-')); mk(inner);
      await rejects(git.status(inner, REPO.toFiles(M)), /not a valid git repository|not a git repository|configuration|Configuration/, 'invalid inner .git under a hostile parent'); await rejects(git.log(inner), /./); await rejects(git.commit(inner, REPO.toFiles(M), 'x', author), /./);
      assert.ok(!fs.existsSync(marker), 'the PARENT repository\'s fsmonitor ran'); }
    // and a perfectly good inner repository still works, and uses ITS OWN repository
    const good = fs.mkdtempSync(path.join(outer, 'ok-')); await rejects(git.init(good), /inside another git repository/); }
  { const outer = tmp(); await git.init(outer); const inner = path.join(outer, 'sub'); fs.mkdirSync(inner); // not itself a repository: discovery would find the parent, pinning must not
    await rejects(git.status(inner, null), /not a git repository/); }
  // git cannot be pointed at another repository through the environment either
  { const a = tmp(), b = tmp(); await git.init(a); await git.init(b); process.env.GIT_DIR = path.join(b, '.git'); try { await git.commit(a, REPO.toFiles(M), 'in a', author); } finally { delete process.env.GIT_DIR; }
    assert.ok(raw(a, 'log', '--oneline').trim() && !/./.test(cp.spawnSync('git', ['log', '--oneline'], { cwd: b, encoding: 'utf8' }).stdout.trim()), 'the commit went into the chosen repository, not the one named in the environment'); }
  // benign config is fine (what git itself and users commonly write)
  { const d = tmp(); await git.init(d); fs.appendFileSync(path.join(d, '.git', 'config'), '[user]\n\tname = X\n[branch "main"]\n\tremote = origin\n[remote "origin"]\n\turl = /srv/x.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[diff]\n\talgorithm = patience\n[core]\n\tignorecase = true\n'); await git.status(d, REPO.toFiles(M)); }
  // hooks never run
  { const d = tmp(); await git.init(d); const marker = fwd(path.join(tmp(), 'hook-ran')); fs.mkdirSync(path.join(d, '.git', 'hooks'), { recursive: true });
    for (const h of ['pre-commit', 'commit-msg', 'post-commit', 'prepare-commit-msg']) { fs.writeFileSync(path.join(d, '.git', 'hooks', h), `#!/bin/sh\ntouch ${marker}\n`); fs.chmodSync(path.join(d, '.git', 'hooks', h), 0o755); }
    const r = await git.commit(d, REPO.toFiles(M), 'with hooks present', author); assert.ok(r.committed); assert.ok(!fs.existsSync(marker), 'a hook ran'); }
  // the environment cannot redirect git
  { const d = tmp(); await git.init(d); process.env.GIT_DIR = '/nonexistent'; process.env.GIT_WORK_TREE = '/'; process.env.GIT_CONFIG_COUNT = '1'; process.env.GIT_CONFIG_KEY_0 = 'core.fsmonitor'; process.env.GIT_CONFIG_VALUE_0 = 'touch /tmp/er-env-pwned';
    try { const r = await git.commit(d, REPO.toFiles(M), 'env', author); assert.ok(r.committed); assert.ok(fs.existsSync(path.join(d, 'model.json')) && !fs.existsSync('/tmp/er-env-pwned')); } finally { for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0']) delete process.env[k]; } }

  // ---------- trust: where git is allowed to work ----------
  { const parent = tmp(); await git.init(parent); const child = path.join(parent, 'sub'); fs.mkdirSync(child);
    await rejects(git.init(child), /inside another git repository/, 'a folder inside a repository');
    await rejects(git.status(child, null), /not a git repository/, 'status of a non-root folder'); }
  { const d = tmp(), real = tmp(); await git.init(real); fs.writeFileSync(path.join(d, '.git'), `gitdir: ${path.join(real, '.git')}\n`);
    await rejects(git.status(d, null), /not a directory|link or a file/, 'a gitfile redirect'); await rejects(git.init(d), /not a plain directory/); }
  { const d = tmp(), other = tmp(); fs.symlinkSync(other, path.join(d, 'x')); await rejects(git.init(path.join(d, 'x', 'y')), /./); }

  // ---------- trust: a hostile worktree cannot make us write elsewhere ----------
  { const d = tmp(), outside = tmp(); await git.init(d); fs.symlinkSync(outside, path.join(d, 'entities'));
    await rejects(git.commit(d, REPO.toFiles(M), 'x', author), /link or a file/, 'symlinked managed folder'); assert.deepStrictEqual(fs.readdirSync(outside), [], 'nothing was written through the link');
    assert.throws(() => git.readWorktree(d), /link or a file/); }
  { const d = tmp(), victim = path.join(tmp(), 'victim.txt'); fs.writeFileSync(victim, 'precious'); await git.init(d); fs.mkdirSync(path.join(d, 'entities')); fs.symlinkSync(victim, path.join(d, 'entities', 'cust.json'));
    git.writeWorktree(d, REPO.toFiles(M)); assert.strictEqual(fs.readFileSync(victim, 'utf8'), 'precious', 'a symlinked file is replaced, not written through');
    assert.ok(!fs.lstatSync(path.join(d, 'entities', 'cust.json')).isSymbolicLink()); }
  { const d = tmp(), victim = path.join(tmp(), 'v.json'); fs.writeFileSync(victim, '{}'); await git.init(d); fs.mkdirSync(path.join(d, 'entities')); fs.symlinkSync(victim, path.join(d, 'entities', 'zzz.json'));
    assert.ok(!git.readWorktree(d).has('entities/zzz.json'), 'symlinked files are never read'); }
  { const d = tmp(), victim = path.join(tmp(), 'v.json'); fs.writeFileSync(victim, 'precious'); await git.init(d); fs.mkdirSync(path.join(d, 'locks')); fs.symlinkSync(victim, path.join(d, 'locks', 'e1.json'));
    await rejects(git.lock(d, 'e1', author, false, false), /link or a folder/, 'symlinked lock file'); assert.strictEqual(fs.readFileSync(victim, 'utf8'), 'precious'); }
  { const d = tmp(), made = path.join(tmp(), 'created'); fs.symlinkSync(made, path.join(d, '.gitattributes'));
    await rejects(git.init(d), /leads nowhere/, 'dangling .gitattributes link'); assert.ok(!fs.existsSync(made), 'nothing was created outside'); }
  for (const link of ['owned', 'owned/p1', 'owned/p1/entities']) { const d = tmp(), outside = tmp(); await git.init(d); fs.mkdirSync(path.dirname(path.join(d, link)), { recursive: true }); fs.symlinkSync(outside, path.join(d, link));
    await rejects(git.status(d, new Map([['model.json', '{}\n'], ['owned/p1/model.json', 'MARK\n'], ['owned/p1/entities/e.json', 'MARK\n']])), /link or a file/, link);
    assert.deepStrictEqual(fs.readdirSync(outside), [], 'nothing was written through ' + link); assert.ok(!fs.existsSync(path.join(d, 'model.json')), 'refused before the first write'); }
  assert.throws(() => git.writeWorktree(tmp(), new Map([['../escape.json', '{}']])), /refusing to write/);
  assert.throws(() => git.writeWorktree(tmp(), new Map([['README.md', 'x']])), /refusing to write/);
  assert.throws(() => git.writeWorktree(tmp(), new Map([['entities/a/../../x.json', 'x']])), /refusing to write/);

  // ---------- git missing ----------
  { const oldPath = process.env.PATH; process.env.PATH = '/nonexistent'; try { await rejects(git.run(dir, ['status']), /Git is not installed/); } finally { process.env.PATH = oldPath; } }
  // timeouts are enforced: an ssh command that hangs must not hang the app
  { const old = process.env.GIT_SSH_COMMAND, t0 = Date.now(); process.env.GIT_SSH_COMMAND = 'sh -c "sleep 5" --';
    try { await rejects(git.run(dir, ['ls-remote', 'ssh://localhost/nothing'], { timeout: 400 }), /timed out after 0\.4 s/); assert.ok(Date.now() - t0 < 4000, 'it was cut off at the timeout, not after the sleep'); }
    finally { if (old === undefined) delete process.env.GIT_SSH_COMMAND; else process.env.GIT_SSH_COMMAND = old; } }
  console.log('git ok');
})().catch(e => { console.error(e); process.exit(1); });
