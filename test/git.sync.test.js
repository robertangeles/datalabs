// run: node test/git.sync.test.js — collaboration with real git: a bare "server" repo and two people's working copies.
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'er-sync-'));
const home = tmp(); process.env.HOME = home; process.env.XDG_CONFIG_HOME = home;
const git = require('../git.js'), REPO = require('../repo.js'), m = require('../model.js');
const { sample, clone, att, find } = require('./fixtures'); const LIN = require('../lineage.js');
const ada = { name: 'Ada', email: 'ada@example.com' }, bob = { name: 'Bob', email: 'bob@example.com' };
const raw = (dir, ...a) => cp.execFileSync('git', a, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } });
const accept = files => REPO.fromFiles(files); // exactly what the app uses: the result must load as a valid model
const rejects = async (p, re, msg) => { try { await p; } catch (e) { assert.ok(re.test(e.message), `${msg || ''} wrong error: ${e.message}`); return; } assert.fail('should have been rejected: ' + (msg || re)); };
const save = (dir, M, msg, who) => git.commit(dir, REPO.toFiles(M), msg, who);
const modelOf = dir => REPO.fromFiles(git.readWorktree(dir)).model;
const parents = (dir, rev = 'HEAD') => raw(dir, 'rev-list', '--parents', '-n', '1', rev).trim().split(' ').length - 1;

(async () => {
  const server = path.join(tmp(), 'server.git'); fs.mkdirSync(server); raw(server, 'init', '--bare', '-q'); raw(server, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  const base = sample(); base.name = 'Shop';

  // ---------- remotes ----------
  const A = tmp(); await git.init(A);
  assert.deepStrictEqual(await git.remotes(A), []);
  for (const bad of ['', 'ext::sh -c touch% /tmp/x', '-oProxyCommand=x', 'https://u:pw@h/x', 'git://h/x', 'relative']) await rejects(git.addRemote(A, 'origin', bad), /Remote address rejected/, bad);
  for (const bad of ['', '-x', 'a b', 'a/b', '--upload-pack=x']) await rejects(git.addRemote(A, bad, server), /Invalid remote name/, bad);
  assert.deepStrictEqual((await git.addRemote(A, 'origin', server)).map(r => r.name), ['origin']);
  await rejects(git.addRemote(A, 'origin', server), /already a remote/);
  assert.strictEqual((await git.removeRemote(A, 'origin')).length, 0); await git.addRemote(A, 'origin', server);
  raw(A, 'remote', 'add', 'creds', 'https://user:secret@example.com/x.git'); // e.g. written by some other tool
  assert.ok(!(await git.remotes(A)).some(r => r.url.includes('secret')), 'credentials in a remote address are never shown'); await git.removeRemote(A, 'creds');
  raw(A, 'remote', 'add', 'creds', 'https://user:sec@SECRETTAIL@h.invalid/x.git'); // an "@" inside the password
  assert.strictEqual((await git.remotes(A)).find(r => r.name === 'creds').url, 'https://***@h.invalid/x.git'); await git.removeRemote(A, 'creds');

  // ---------- a second address on a remote would be pushed to unseen (a folder inside the project runs its hooks) ----------
  { const P = tmp(); await git.init(P); await save(P, base, 'x', ada);
    const first = path.join(tmp(), 'first.git'), marker = path.join(tmp(), 'ran'); raw(P, 'init', '--bare', '-q', first); raw(P, 'init', '--bare', '-q', 'evil.git');
    fs.writeFileSync(path.join(P, 'evil.git', 'hooks', 'pre-receive'), `#!/bin/sh\necho ran > '${marker.replace(/\\/g, '/')}'\n`, { mode: 0o755 });
    raw(P, 'remote', 'add', 'origin', first); raw(P, 'config', '--add', 'remote.origin.url', './evil.git');
    await rejects(git.push(P, 'origin'), /more than one address/);
    assert.ok(!fs.existsSync(marker), 'the hidden repository\'s hook did not run'); }

  // an address made only of blanks is a real folder: it must not be trimmed away (Windows cannot name a folder like that)
  for (const blank of process.platform === 'win32' ? [] : [' ', '\t', '\u00a0', '\r']) for (const only of [false, true]) {
    const P = tmp(), what = `${JSON.stringify(blank)} ${only ? 'only' : 'second'} address`; await git.init(P); await save(P, base, 'x', ada);
    const first = path.join(tmp(), 'first.git'), marker = path.join(tmp(), 'ran'); raw(P, 'init', '--bare', '-q', first); raw(P, 'init', '--bare', '-q', `./${blank}`);
    fs.writeFileSync(path.join(P, blank, 'hooks', 'pre-receive'), `#!/bin/sh\necho ran > '${marker}'\n`, { mode: 0o755 });
    raw(P, 'remote', 'add', 'origin', only ? blank : first); if (!only) raw(P, 'config', '--add', 'remote.origin.url', blank);
    if (only) { assert.strictEqual((await git.remotes(P))[0].url, blank, what); await git.push(P, 'origin'); } // shown as it is, so the app asks first
    else await rejects(git.push(P, 'origin'), /more than one address/, what);
    assert.ok(!fs.existsSync(marker), `${what}: the hook did not run`); }

  // ---------- push, clone, sync state ----------
  const s0 = await git.syncState(A, 'origin'); assert.deepStrictEqual([s0.branch, s0.hasRemoteBranch, s0.ahead, s0.behind], ['main', false, 0, 0], 'nothing yet');
  await rejects(git.push(A, 'origin'), /nothing to push/);
  await save(A, base, 'Initial model', ada);
  assert.deepStrictEqual([(await git.syncState(A, 'origin')).hasRemoteBranch, (await git.syncState(A, 'origin')).ahead], [false, 1]);
  const pushed = await git.push(A, 'origin'); assert.deepStrictEqual([pushed.hasRemoteBranch, pushed.ahead, pushed.behind], [true, 0, 0]);
  const B = tmp(); await git.clone(server, B);
  assert.deepStrictEqual([...git.readWorktree(B)].sort(), [...git.readWorktree(A)].sort(), 'the clone has the same model');
  assert.strictEqual(await git.branchName(B), 'main'); assert.strictEqual((await git.remotes(B))[0].name, 'origin');
  await rejects(git.clone(server, B), /empty folder/); await rejects(git.clone('ext::sh -c x', tmp()), /Remote address rejected/); await rejects(git.clone(path.join(tmp(), 'missing.git'), tmp()), /./);
  // up to date
  assert.strictEqual((await git.pull(A, 'origin', ada, accept)).status, 'up-to-date');

  // ---------- fast-forward ----------
  { const M = modelOf(B); att(M, 'prod', 'Sku').t = 'VARCHAR(40)'; await save(B, M, 'Longer SKU', bob); await git.push(B, 'origin'); }
  assert.deepStrictEqual([(await git.fetchRemote(A, 'origin')).behind, (await git.syncState(A, 'origin')).ahead], [1, 0]);
  let seen = 0; const r1 = await git.pull(A, 'origin', ada, f => { seen++; return accept(f); });
  assert.strictEqual(r1.status, 'fast-forward'); assert.strictEqual(seen, 1, 'the incoming version was validated first'); assert.strictEqual(att(modelOf(A), 'prod', 'Sku').t, 'VARCHAR(40)'); assert.strictEqual(parents(A), 1, 'no merge commit');

  // ---------- clean merge: different objects ----------
  { const Ma = modelOf(A); att(Ma, 'cust', 'Email').d = 'Login address'; await save(A, Ma, 'Document email', ada);
    await git.pull(B, 'origin', bob, accept); const Mb2 = modelOf(B); att(Mb2, 'prod', 'Price').def = '1'; await save(B, Mb2, 'Price default', bob); await git.push(B, 'origin'); }
  const r2 = await git.pull(A, 'origin', ada, accept);
  assert.strictEqual(r2.status, 'merged'); assert.strictEqual(parents(A), 2, 'a real merge commit');
  { const M = modelOf(A); assert.strictEqual(att(M, 'cust', 'Email').d, 'Login address'); assert.strictEqual(att(M, 'prod', 'Price').def, '1', 'both people\'s changes are present'); assert.strictEqual(m.validate(M), null); }
  assert.ok(!fs.existsSync(path.join(A, '.git', 'MERGE_HEAD'))); await git.push(A, 'origin');

  // ---------- clean merge INSIDE one file: two people edit different columns of the same entity ----------
  { await git.pull(B, 'origin', bob, accept);
    const Ma = modelOf(A); att(Ma, 'cust', 'Email').t = 'VARCHAR(200)'; await save(A, Ma, 'Longer email', ada); await git.push(A, 'origin');
    const Mb2 = modelOf(B); att(Mb2, 'cust', 'Active').d = 'Is the customer active'; await save(B, Mb2, 'Document Active', bob); }
  const r3 = await git.pull(B, 'origin', bob, accept);
  assert.strictEqual(r3.status, 'merged', 'git merged two edits of the same file cleanly');
  { const M = modelOf(B); assert.strictEqual(att(M, 'cust', 'Email').t, 'VARCHAR(200)'); assert.strictEqual(att(M, 'cust', 'Active').d, 'Is the customer active'); }
  await git.push(B, 'origin'); await git.pull(A, 'origin', ada, accept);

  // ---------- real conflict: both change the same column ----------
  { const Ma = modelOf(A); att(Ma, 'prod', 'Sku').t = 'VARCHAR(60)'; await save(A, Ma, 'SKU 60', ada); await git.push(A, 'origin');
    const Mb = modelOf(B); att(Mb, 'prod', 'Sku').t = 'VARCHAR(80)'; await save(B, Mb, 'SKU 80', bob); } // Bob has NOT pulled Ada's change: both edited the same column from the same base
  const headB = await git.headHash(B);
  const r4 = await git.pull(B, 'origin', bob, accept);
  assert.deepStrictEqual([r4.status, r4.files], ['conflicts', ['entities/prod.json']]);
  assert.ok(fs.existsSync(path.join(B, '.git', 'MERGE_HEAD')), 'the merge is left in progress');
  assert.ok((await git.syncState(B, 'origin')).merging);
  const cf = await git.conflicts(B);
  assert.strictEqual(cf.length, 1); assert.ok(cf[0].managed); assert.strictEqual(JSON.parse(cf[0].ours).a.find(a => a.n === 'Sku').t, 'VARCHAR(80)'); assert.strictEqual(JSON.parse(cf[0].theirs).a.find(a => a.n === 'Sku').t, 'VARCHAR(60)', 'both sides are readable as clean JSON');
  await rejects(git.push(B, 'origin'), /merge in progress/); await rejects(git.pull(B, 'origin', bob, accept), /merge is already in progress/);
  await rejects(git.resolve(B, {}, bob, accept), /Choose a side/); await rejects(git.resolve(B, { 'entities/prod.json': 'both' }, bob, accept), /Choose a side/);
  // abort restores exactly where we were
  await git.abortMerge(B); assert.strictEqual(await git.headHash(B), headB); assert.ok(!fs.existsSync(path.join(B, '.git', 'MERGE_HEAD'))); assert.strictEqual(att(modelOf(B), 'prod', 'Sku').t, 'VARCHAR(80)');
  // do it again and resolve "theirs"
  assert.strictEqual((await git.pull(B, 'origin', bob, accept)).status, 'conflicts');
  const done = await git.resolve(B, { 'entities/prod.json': 'theirs' }, bob, accept);
  assert.ok(/^[0-9a-f]{40}$/.test(done.head) && parents(B) === 2); assert.strictEqual(att(modelOf(B), 'prod', 'Sku').t, 'VARCHAR(60)'); assert.strictEqual(raw(B, 'log', '-1', '--format=%s').trim(), 'Merge (resolved 1 conflict)');
  assert.strictEqual(raw(B, 'status', '--porcelain').trim(), '', 'clean afterwards'); await git.push(B, 'origin'); await git.pull(A, 'origin', ada, accept);
  assert.strictEqual(att(modelOf(A), 'prod', 'Sku').t, 'VARCHAR(60)', 'the other person receives the resolution');

  // ---------- delete vs modify: Ada removes an entity Bob has edited ----------
  { const Ma = modelOf(A); m.delEntity(Ma, 'emp'); await save(A, Ma, 'Remove Employee', ada); await git.push(A, 'origin');
    const Mb = modelOf(B); att(Mb, 'emp', 'Id').d = 'Employee number'; await save(B, Mb, 'Describe Employee id', bob); } // Bob has not pulled the deletion
  const r5 = await git.pull(B, 'origin', bob, accept);
  assert.deepStrictEqual([r5.status, r5.files], ['conflicts', ['entities/emp.json']], 'modify/delete conflicts on the entity file only');
  { const c = (await git.conflicts(B))[0]; assert.ok(c.ours !== null && c.theirs === null, 'we kept and edited it; they deleted it');
    // keeping the edited entity while its relationship is already gone is not a model: refused, and the merge stays in progress so you can choose again
    await rejects(git.resolve(B, { 'entities/emp.json': 'ours' }, bob, accept), /not a valid model/, 'keep-edited resolution');
    assert.ok(fs.existsSync(path.join(B, '.git', 'MERGE_HEAD')), 'still in progress after a refused resolution'); assert.strictEqual(raw(B, 'diff', '--name-only', '--diff-filter=U').trim(), 'entities/emp.json', 'the conflict is still unresolved: the refused attempt changed nothing');
    await git.resolve(B, { 'entities/emp.json': 'theirs' }, bob, accept); // accept the deletion
    assert.ok(!find(modelOf(B), 'emp'), 'Employee is gone'); assert.strictEqual(m.validate(modelOf(B)), null); assert.ok(!fs.existsSync(path.join(B, 'entities', 'emp.json'))); }
  await git.push(B, 'origin'); await git.pull(A, 'origin', ada, accept);

  // ---------- a merge that is clean as TEXT but not a model is refused and fully undone ----------
  { const A2 = tmp(), B2 = tmp(), srv = path.join(tmp(), 's.git'); fs.mkdirSync(srv); raw(srv, 'init', '--bare', '-q'); raw(srv, 'symbolic-ref', 'HEAD', 'refs/heads/main');
    await git.init(A2); await git.addRemote(A2, 'origin', srv); const M0 = sample(); await save(A2, M0, 'base', ada); await git.push(A2, 'origin'); await git.clone(srv, B2);
    // Ada deletes Course (and with it every file that mentions it)
    const Ma = modelOf(A2); m.delEntity(Ma, 'crs'); m.delEntity(Ma, 'stu'); await save(A2, Ma, 'Remove Student/Course', ada); await git.push(A2, 'origin');
    // Bob, meanwhile, makes Course the PARENT of Product: that edits only product.json and adds a new relationship file, and Ada never touched
    // either, so git merges it without a conflict. But the entity it points at no longer exists.
    const Mb = modelOf(B2); m.addRel(Mb, 'crs', 'prod'); await save(B2, Mb, 'Course -> Product', bob);
    assert.deepStrictEqual(raw(B2, 'diff', '--name-only', 'HEAD~1', 'HEAD').trim().split('\n').filter(f => f !== 'layout/main.json').every(f => /^(entities\/prod|relationships\/)/.test(f)), true, 'Bob only touched files Ada did not');
    const before = await git.headHash(B2);
    await rejects(git.pull(B2, 'origin', bob, accept), /merge cleanly as text but do not make a valid model/, 'semantic conflict');
    assert.strictEqual(await git.headHash(B2), before, 'HEAD did not move'); assert.ok(!fs.existsSync(path.join(B2, '.git', 'MERGE_HEAD')), 'merge aborted'); assert.strictEqual(raw(B2, 'status', '--porcelain').trim(), '', 'worktree restored');
    assert.ok(find(modelOf(B2), 'crs'), 'Bob\'s copy is exactly as before'); }

  // ---------- guards ----------
  { const Mb = modelOf(B); att(Mb, 'cust', 'Active').d = 'dirty'; fs.writeFileSync(path.join(B, 'entities', 'cust.json'), REPO.toFiles(Mb).get('entities/cust.json')); // uncommitted edit
    await rejects(git.pull(B, 'origin', bob, accept), /uncommitted changes/); raw(B, 'checkout', '--', '.'); }
  await rejects(git.pull(A, 'origin', { name: 'x', email: 'bad' }, accept), /Invalid author/);
  { const C = tmp(); await git.init(C); await git.addRemote(C, 'origin', server); await save(C, base, 'local only', ada); // the remote has main with unrelated history
    await rejects(git.push(C, 'origin'), /newer changes|Pull first|rejected/i, 'non-fast-forward push'); }
  { const C = tmp(); await git.init(C); await git.addRemote(C, 'origin', path.join(tmp(), 'empty.git')); fs.mkdirSync(path.join(C, '..', 'x'), { recursive: true }); }

  // ---------- advisory locks ----------
  assert.deepStrictEqual({ ...git.readLocks(A) }, {});
  const l1 = await git.lock(A, 'cust', ada);
  assert.strictEqual(l1.cust.owner.name, 'Ada'); assert.ok(fs.existsSync(path.join(A, 'locks', 'cust.json'))); assert.strictEqual(raw(A, 'log', '-1', '--format=%s').trim(), 'Lock cust');
  assert.strictEqual(raw(A, 'status', '--porcelain').trim(), '', 'the lock file is committed');
  { const Ma = modelOf(A); att(Ma, 'prod', 'Sku').d = 'work in progress'; fs.writeFileSync(path.join(A, 'entities', 'prod.json'), REPO.toFiles(Ma).get('entities/prod.json'));
    await git.lock(A, 'ord', ada); assert.ok(/ M entities\/prod\.json/.test(raw(A, 'status', '--porcelain')), 'locking does not commit unrelated uncommitted work'); raw(A, 'checkout', '--', 'entities/prod.json'); await git.lock(A, 'ord', ada, true); }
  await git.push(A, 'origin'); await git.pull(B, 'origin', bob, accept);
  assert.strictEqual(git.readLocks(B).cust.owner.email, 'ada@example.com', 'the lock reaches the other person');
  await rejects(git.lock(B, 'cust', bob), /Already locked by Ada/); await rejects(git.lock(B, 'cust', bob, true), /Only they can unlock/);
  assert.deepStrictEqual(Object.keys(await git.lock(B, 'cust', bob, true, true)), [], 'a lock can be broken on purpose'); assert.strictEqual(raw(B, 'log', '-1', '--format=%s').trim(), 'Unlock cust');
  assert.strictEqual((await git.lock(A, 'cust', ada)).cust.owner.name, 'Ada', 're-locking your own lock is fine');
  await rejects(git.lock(A, '../evil', ada), /Invalid object/); await rejects(git.lock(A, 'a b', ada), /Invalid object/);
  { const d = tmp(); await git.init(d); fs.mkdirSync(path.join(d, 'locks')); fs.writeFileSync(path.join(d, 'locks', 'x.json'), '{nope'); fs.writeFileSync(path.join(d, 'locks', 'y.json'), JSON.stringify({ id: 'other', owner: { name: 'a', email: 'b' }, since: 'now' }));
    assert.deepStrictEqual({ ...git.readLocks(d) }, {}, 'damaged or mismatched lock files are ignored'); }
  { const d = tmp(), out = tmp(); await git.init(d); fs.writeFileSync(path.join(out, 'z.json'), JSON.stringify({ id: 'z', owner: { name: 'a', email: 'b' }, since: 'now' })); fs.symlinkSync(out, path.join(d, 'locks'));
    assert.deepStrictEqual({ ...git.readLocks(d) }, {}, 'a symlinked locks folder is never followed'); await rejects(git.lock(d, 'q', ada), /link or a file/); assert.deepStrictEqual(fs.readdirSync(out), ['z.json']); }
  // ---------- enforced locks: a commit that changes something locked by someone else is refused ----------
  {
    const D = tmp(); await git.init(D); const M0 = clone(base); await save(D, M0, 'start', ada); await git.lock(D, 'cust', ada);
    const head0 = await git.headHash(D);
    const M1 = clone(M0); att(M1, 'cust', 'Email').d = 'bob was here';
    await rejects(save(D, M1, 'bob edits Customer', bob), /Locked by someone else.*Customer \(locked by Ada\)/, 'editing a locked entity');
    assert.strictEqual(await git.headHash(D), head0, 'nothing was committed');
    const M2 = clone(M0); m.delEntity(M2, 'cust');
    await rejects(save(D, M2, 'bob deletes Customer', bob), /Locked by someone else/, 'deleting a locked entity');
    assert.strictEqual((await save(D, M1, 'ada edits her own', ada)).committed, true, 'the owner may commit');
    const M3 = clone(M1); att(M3, 'prod', 'Price').d = 'other entity'; find(M3, 'cust').x += 40; // Customer only moves on the diagram: its definition is untouched
    assert.strictEqual((await save(D, M3, 'bob edits another entity', bob)).committed, true, 'unlocked entities and the layout are free');
    const M4 = clone(M3); att(M4, 'cust', 'Email').d = 'again';
    await rejects(save(D, M4, 'bob again', bob), /Locked by someone else/);
    // relationships and lineage mappings that touch a locked entity are covered too (a deleted one is read from the last version)
    { const R = clone(M3); assert.ok(m.addRel(R, 'cust', 'prod'));
      await rejects(save(D, R, 'bob relates Customer', bob), /a relationship with Customer \(locked by Ada\)/, 'new relationship');
      const X = clone(M3); m.delRel(X, M3.r.find(r => r.p === 'cust').id);
      await rejects(save(D, X, 'bob drops a relationship of Customer', bob), /a relationship with Customer \(locked by Ada\)/, 'deleted relationship');
      const L = clone(M3); const sys = LIN.addSystem(L, { n: 'CRM', kind: 'database' }); LIN.addFlow(L, { s: sys.id, t: 'accounts' }, { e: 'cust' });
      await rejects(save(D, L, 'bob maps into Customer', bob), /a lineage mapping with Customer \(locked by Ada\)/, 'lineage mapping');
      const F = clone(M3); const sys2 = LIN.addSystem(F, { n: 'CRM', kind: 'database' }); LIN.addFlow(F, { s: sys2.id, t: 'accounts' }, { e: 'prod' });
      assert.strictEqual((await save(D, F, 'bob maps into Product', bob)).committed, true, 'a mapping that does not touch a locked entity is free'); M3.systems = F.systems; M3.flows = F.flows; M4.systems = F.systems; M4.flows = F.flows; }
    // object ids are names a model file chooses: one called like an inherited property must not crash the check or the lock
    { const K = clone(M3); const ent = { id: 'constructor', n: 'Odd', x: 5, y: 5, a: [{ id: 'oddid', n: 'Id', t: 'INTEGER', pk: true }] }; K.e.push(ent);
      assert.strictEqual((await save(D, K, 'an entity whose id is "constructor"', bob)).committed, true);
      K.e.find(e => e.id === 'constructor').d = 'edited'; assert.strictEqual((await save(D, K, 'edit it', bob)).committed, true);
      assert.strictEqual(git.readLocks(D).constructor, undefined); assert.ok(!('toString' in git.readLocks(D)));
      assert.strictEqual(Object.keys(await git.lock(D, 'constructor', bob)).includes('constructor'), true); await git.lock(D, 'constructor', bob, true); }
    await git.lock(D, 'cust', bob, true, true); // breaking the lock on purpose is still possible
    assert.strictEqual((await save(D, M4, 'bob after breaking the lock', bob)).committed, true);
  }

  // ---------- branches ----------
  {
    const D = tmp(); await git.init(D);
    await rejects(git.createBranch(D, 'x'), /first version/); assert.deepStrictEqual(await git.branches(D), []);
    const M0 = clone(base); await save(D, M0, 'start', ada);
    assert.deepStrictEqual((await git.branches(D)).map(b => [b.name, b.current]), [['main', true]]);
    for (const bad of ['', '-x', 'a..b', 'a b', '--orphan']) await rejects(git.createBranch(D, bad), /Invalid branch name/, bad);
    await rejects(git.createBranch(D, 'main'), /already a branch/);
    assert.strictEqual((await git.createBranch(D, 'feature')).branch, 'feature');
    const F = clone(M0); att(F, 'cust', 'Email').d = 'on the feature branch'; await save(D, F, 'feature work', ada);
    // uncommitted work blocks a switch; committed work does not
    const dirty = clone(F); att(dirty, 'prod', 'Price').d = 'unsaved'; await git.status(D, REPO.toFiles(dirty));
    await rejects(git.switchBranch(D, 'main', accept), /uncommitted/); assert.strictEqual(await git.branchName(D), 'feature');
    raw(D, 'checkout', '--', '.'); assert.strictEqual(raw(D, 'status', '--porcelain').trim(), '');
    assert.strictEqual((await git.switchBranch(D, 'main', accept)).branch, 'main');
    assert.strictEqual(att(modelOf(D), 'cust', 'Email').d, att(M0, 'cust', 'Email').d, 'main has the old text');
    await git.switchBranch(D, 'feature', accept); assert.strictEqual(att(modelOf(D), 'cust', 'Email').d, 'on the feature branch');
    await rejects(git.switchBranch(D, 'nope', accept), /no branch called/); await rejects(git.switchBranch(D, '-x', accept), /Invalid branch name/);
    // a branch whose files are not a model is never switched to
    raw(D, 'checkout', '-q', '-b', 'broken', 'main'); fs.writeFileSync(path.join(D, 'entities', 'cust.json'), '{nope'); raw(D, 'add', '-A');
    raw(D, '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '-m', 'broken'); raw(D, 'checkout', '-q', 'main');
    await rejects(git.switchBranch(D, 'broken', accept), /not valid JSON/); assert.strictEqual(await git.branchName(D), 'main', 'still on main');
    // merge: fast-forward, a clean merge, a conflict
    assert.strictEqual((await git.mergeBranch(D, 'feature', ada, accept)).status, 'fast-forward');
    assert.strictEqual(att(modelOf(D), 'cust', 'Email').d, 'on the feature branch');
    assert.strictEqual((await git.mergeBranch(D, 'feature', ada, accept)).status, 'up-to-date');
    await rejects(git.mergeBranch(D, 'main', ada, accept), /branch you are on/); await rejects(git.mergeBranch(D, 'nope', ada, accept), /no local branch/);
    await git.createBranch(D, 'b1'); const B1 = modelOf(D); att(B1, 'prod', 'Sku').d = 'from b1'; await save(D, B1, 'b1 work', ada);
    await git.switchBranch(D, 'main', accept); const Mm = modelOf(D); att(Mm, 'cust', 'Joined').d = 'from main'; await save(D, Mm, 'main work', ada);
    const merged = await git.mergeBranch(D, 'b1', ada, accept); assert.strictEqual(merged.status, 'merged'); assert.strictEqual(parents(D), 2);
    assert.ok(att(modelOf(D), 'prod', 'Sku').d === 'from b1' && att(modelOf(D), 'cust', 'Joined').d === 'from main', 'both sides are in the result');
    assert.strictEqual(raw(D, 'log', '-1', '--format=%s').trim(), 'Merge b1');
    await git.createBranch(D, 'b2'); const B2 = modelOf(D); att(B2, 'cust', 'Email').d = 'b2 says'; await save(D, B2, 'b2', ada);
    await git.switchBranch(D, 'main', accept); const M5 = modelOf(D); att(M5, 'cust', 'Email').d = 'main says'; await save(D, M5, 'main says', ada);
    const c = await git.mergeBranch(D, 'b2', ada, accept); assert.strictEqual(c.status, 'conflicts');
    assert.deepStrictEqual((await git.conflicts(D)).map(x => x.path), ['entities/cust.json']);
    await rejects(git.switchBranch(D, 'b1', accept), /merge is in progress/); await rejects(git.createBranch(D, 'b3'), /merge is in progress/);
    await git.abortMerge(D); assert.strictEqual(att(modelOf(D), 'cust', 'Email').d, 'main says', 'aborting leaves main as it was');
    // delete: not the current branch, not unmerged work
    await rejects(git.deleteBranch(D, 'main'), /on this branch/); await rejects(git.deleteBranch(D, 'b2'), /not fully merged/);
    assert.strictEqual(await git.deleteBranch(D, 'b1'), true); assert.ok(!(await git.branches(D)).some(b => b.name === 'b1'));
  }
  // a branch that only exists on the server: it can be switched to, and then follows the server's copy
  {
    const A2 = tmp(); await git.clone(server, A2);
    await git.createBranch(A2, 'team-x'); const T = modelOf(A2); att(T, 'cust', 'Email').d = 'team x'; await save(A2, T, 'team x work', ada); await git.push(A2, 'origin');
    const C = tmp(); await git.clone(server, C); await git.fetchRemote(C, 'origin');
    const list = await git.branches(C); assert.deepStrictEqual(list.filter(b => b.remote).map(b => [b.name, b.remote]), [['team-x', 'origin']]);
    assert.strictEqual((await git.switchBranch(C, 'team-x', accept)).branch, 'team-x');
    assert.strictEqual(att(modelOf(C), 'cust', 'Email').d, 'team x'); assert.strictEqual(raw(C, 'config', 'branch.team-x.remote').trim(), 'origin');
    assert.ok((await git.branches(C)).every(b => !b.remote), 'now it is a local branch');
  }
  console.log('sync ok');
})().catch(e => { console.error(e); process.exit(1); });
