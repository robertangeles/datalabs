// Browser tests for Close Project while a git reply is still on its way. A reply that lands after the project closed must not bring it back,
// and must not change a project opened after it (another folder, or the same folder opened again). (round23 failed on Windows runners when
// the commit's reply came in just after Close Project: repo was set again on a blank model, so the app said "Project claims" over an Untitled
// document.) ER_TEST_IPC_DELAY "gate" (test/stub-dialogs.js) holds a reply back after its work is done until the test lets it go, so the late
// order is certain instead of a matter of machine speed, and each test checks the reply really was still on its way when the project closed.
const assert = require('assert'), cp = require('child_process'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, until, cmd, addE, nameEntity } = require('../helpers');

const git = (d, ...a) => cp.execFileSync('git', a, { cwd: d, encoding: 'utf8' }).trim();
const gated = (...chs) => ({ env: { ER_TEST_IPC_DELAY: JSON.stringify(Object.fromEntries(chs.map(c => [c, 'gate']))) } });
const held = (app, ch) => app.evaluate((_e, c) => process.__ipcHeld[c] || 0, ch);
const waitHeld = async (app, ch) => { for (let i = 0; i < 200 && (await held(app, ch)) !== 1; i++) await new Promise(r => setTimeout(r, 50)); assert.strictEqual(await held(app, ch), 1, `the ${ch} reply is done and held`); };
const letGo = async (app, ch) => assert.strictEqual(await app.evaluate((_e, c) => process.__ipcRelease(c), ch), 1, `one ${ch} reply was still waiting`);
const release = async (app, page, ch) => {
  await letGo(app, ch);
  await until(page, () => busy === 0); // renderer continuation completed, not merely IPC delivery
};
const gate = (app, ch, enabled) => app.evaluate((_e, [c, on]) => process.__ipcGate(c, on), [ch, enabled]);
const editName = (page, name) => page.evaluate(n => { M.name = n; commit(); }, name);
const newProject = async (app, page, name) => {
  const dir = path.join(tmp(), name); fs.mkdirSync(dir);
  await page.keyboard.press('Control+n'); await until(page, () => document.getElementById('pnew').open); await page.fill('#pn-name', name);
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dir] }); await page.click('#pn-ok'); await until(page, d => !document.getElementById('pnew').open && !!repo && repo.dir === d, dir);
  return dir;
};
const closeProject = async (app, page) => {
  await page.evaluate(() => { if (document.getElementById('ver').open) document.getElementById('ver-close').click(); });
  await stub(app, 'showMessageBox', { response: 0 }); // Discard unsaved changes? -> Discard
  await cmd(page, 'projectClose'); await until(page, () => !repo && /No project/.test(document.getElementById('status').textContent));
};
const stillClosed = async page => assert.deepStrictEqual(await page.evaluate(() => [repo, /No project/.test(document.getElementById('status').textContent), document.title.includes('[')]), [null, true, false], 'the late reply did not reopen the closed project');
const versionsTab = async (page, tab) => {
  if (!(await page.evaluate(() => document.getElementById('ver').open))) { await cmd(page, 'versions'); await until(page, () => document.getElementById('ver').open); }
  await page.click(`[data-vtab=${tab}]`);
};
const commitVersion = async (page, message) => { // a branch only switches or merges committed work
  await versionsTab(page, 'changes'); const h0 = await page.evaluate(() => repo.head);
  await page.fill('#ver-name', 'Ada'); await page.fill('#ver-email', 'ada@example.com'); await page.fill('#ver-msg', message);
  await until(page, () => !document.getElementById('ver-commit').disabled); await page.click('#ver-commit');
  await until(page, h => repo.head !== h && !(repo.changes || []).length, h0);
};
const newBranch = async (page, name) => { await versionsTab(page, 'branches'); await page.fill('#ver-branch-name', name); await page.click('#ver-branch-new'); await until(page, n => repo.branch === n, name); };
const finish = async (app, errs) => { assert.deepStrictEqual(errs, [], 'no page errors'); await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
const start = async (...chs) => { const { app, page } = await launch(tmp(), gated(...chs)); const errs = []; page.on('pageerror', e => errs.push(e.message)); return { app, page, errs }; };

module.exports = test => {
  test('projclose8: concurrent switches wait through reply and reload, then retry on UI and disk', async () => {
    const { app, page, errs } = await start('repo:switchBranch', 'repo:status');
    await gate(app, 'repo:status', false);
    const dir = await newProject(app, page, 'switch-serial'); await commitVersion(page, 'Start');
    await newBranch(page, 'other'); await newBranch(page, 'feature');
    await page.click('[data-bact=switch][data-b=main]'); await waitHeld(app, 'repo:switchBranch');
    const blocked = async target => {
      await page.click(`[data-bact=switch][data-b=${target}]`);
      assert.match(await page.locator('#ver-err').textContent(), /switch.*progress|wait.*switch/i, 'blocked click explains the in-flight switch');
      assert.strictEqual(await app.evaluate(() => process.__ipcCalls['repo:switchBranch']), 1, 'second click never reached Git');
      assert.strictEqual(git(dir, 'branch', '--show-current'), 'main');
    };
    await blocked('other');
    assert.strictEqual(await page.evaluate(() => repo.branch), 'feature', 'UI awaits first reply');
    await gate(app, 'repo:status', true); await letGo(app, 'repo:switchBranch'); await waitHeld(app, 'repo:status');
    await blocked('other'); // first reply arrived, but reload has not finished
    await release(app, page, 'repo:status'); await gate(app, 'repo:status', false);
    await until(page, () => repo.branch === 'main' && /Switched to branch main/.test(document.getElementById('toast').textContent));
    await page.click('[data-bact=switch][data-b=other]'); await waitHeld(app, 'repo:switchBranch');
    await release(app, page, 'repo:switchBranch');
    assert.strictEqual(await page.evaluate(() => repo.branch), 'other');
    assert.strictEqual(git(dir, 'branch', '--show-current'), 'other'); await finish(app, errs);
  });

  for (const operation of ['save', 'commit', 'file']) test(`projclose9-${operation}: late edits stay dirty and undo to the sent snapshot is clean`, async () => {
    const ch = operation === 'commit' ? 'repo:commit' : operation === 'file' ? 'file:save' : 'repo:status';
    const { app, page, errs } = await start(ch);
    if (operation !== 'file') await newProject(app, page, 'snapshot-' + operation);
    await editName(page, 'Sent snapshot');
    if (operation === 'commit') {
      await versionsTab(page, 'changes'); await page.fill('#ver-name', 'Ada'); await page.fill('#ver-email', 'ada@example.com'); await page.fill('#ver-msg', 'Sent snapshot');
      await page.click('#ver-commit');
    } else {
      if (operation === 'file') await stub(app, 'showSaveDialog', { canceled: false, filePath: path.join(tmp(), 'snapshot.erm') });
      await page.evaluate(() => { void doSave(false); });
    }
    await waitHeld(app, ch);
    if (operation === 'commit') await page.click('#ver-close');
    const snapshot = await page.evaluate(() => hist[hi]);
    await editName(page, 'Late edit'); await release(app, page, ch);
    assert.strictEqual(await page.evaluate(() => dirty), true, 'late edit is not marked saved');
    assert.strictEqual(await page.evaluate(() => saved), snapshot, 'saved marker matches the sent snapshot');
    await page.evaluate(() => CMDS.undo());
    assert.deepStrictEqual(await page.evaluate(() => [M.name, dirty, document.title.includes('*')]), ['Sent snapshot', false, false]);
    await finish(app, errs);
  });

  test('projclose10: stale duplicate-branch failure leaves replacement errors untouched; current failure still shows', async () => {
    const { app, page, errs } = await start('repo:newBranch');
    await newProject(app, page, 'error-a'); await versionsTab(page, 'branches');
    await page.fill('#ver-branch-name', 'main'); await page.click('#ver-branch-new'); await waitHeld(app, 'repo:newBranch');
    await closeProject(app, page); await newProject(app, page, 'error-b'); await versionsTab(page, 'branches');
    const before = await page.evaluate(() => [document.getElementById('ver-err').textContent, document.getElementById('toast').textContent]);
    await release(app, page, 'repo:newBranch');
    assert.deepStrictEqual(await page.evaluate(() => [document.getElementById('ver-err').textContent, document.getElementById('toast').textContent]), before, 'stale Git failure sets neither visible nor latent errors');
    await page.fill('#ver-branch-name', 'main'); await page.click('#ver-branch-new'); await waitHeld(app, 'repo:newBranch'); await release(app, page, 'repo:newBranch');
    assert.match(await page.locator('#ver-err').textContent(), /already a branch called "main"/); await finish(app, errs);
  });

  test('projclose1: Close Project right after Commit: the version is saved and the project stays closed when the reply comes late', async () => {
    const { app, page, errs } = await start('repo:commit');
    const dir = await newProject(app, page, 'late-commit');
    await addE(page); await nameEntity(page, 'Claim'); await page.keyboard.press('Control+s'); await until(page, () => !document.title.includes('*'), undefined, 10000);
    await versionsTab(page, 'changes');
    await page.fill('#ver-name', 'Ada'); await page.fill('#ver-email', 'ada@example.com'); await page.fill('#ver-msg', 'Add Claim'); await page.click('#ver-commit');
    await waitHeld(app, 'repo:commit'); assert.strictEqual(git(dir, 'rev-list', '--count', 'HEAD'), '2', 'the version is in the repository');
    await closeProject(app, page); await release(app, page, 'repo:commit');
    await stillClosed(page); assert.match(await page.locator('#toast').textContent(), /Saved as version/, 'the commit is still reported');
    await finish(app, errs);
  });

  test('projclose2: Close Project while Save is still running: the project stays closed when the save reply comes late', async () => {
    const { app, page, errs } = await start('repo:status');
    await newProject(app, page, 'late-save');
    await addE(page); await nameEntity(page, 'Claim'); await page.keyboard.press('Control+s'); await waitHeld(app, 'repo:status'); // the reply is held: the document is still dirty
    await closeProject(app, page); await release(app, page, 'repo:status');
    await stillClosed(page); await finish(app, errs);
  });

  test('projclose3: Close Project while a branch switch is on its way: the project stays closed, and the switch is reported', async () => {
    const { app, page, errs } = await start('repo:switchBranch');
    const dir = await newProject(app, page, 'late-switch'); await commitVersion(page, 'Start');
    await newBranch(page, 'feature'); await page.click('[data-bact=switch][data-b=main]'); await waitHeld(app, 'repo:switchBranch');
    assert.strictEqual(git(dir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main', 'the folder is switched');
    await closeProject(app, page); await release(app, page, 'repo:switchBranch');
    await stillClosed(page); assert.deepStrictEqual(errs, [], 'no page errors'); assert.match(await page.locator('#toast').textContent(), /closed is now on branch main/);
    await finish(app, errs);
  });

  test('projclose4: a branch switch of a closed project that lands after another project opened leaves that project alone', async () => {
    const { app, page, errs } = await start('repo:switchBranch');
    await newProject(app, page, 'switch-a'); await addE(page); await nameEntity(page, 'Claim'); await page.keyboard.press('Control+s'); await until(page, () => !document.title.includes('*'), undefined, 10000);
    await commitVersion(page, 'Add Claim'); await newBranch(page, 'feature'); await page.click('[data-bact=switch][data-b=main]'); await waitHeld(app, 'repo:switchBranch');
    await closeProject(app, page);
    const dirB = await newProject(app, page, 'switch-b'); await newBranch(page, 'other');
    const before = await page.evaluate(() => [repo.dir, repo.branch, repo.head, M.name, M.e.length, document.title]);
    await page.evaluate(() => document.getElementById('ver-close').click());
    await release(app, page, 'repo:switchBranch');
    assert.deepStrictEqual(await page.evaluate(() => [repo.dir, repo.branch, repo.head, M.name, M.e.length, document.title]), before, 'project B kept its folder, branch, version and model');
    assert.deepStrictEqual(before.slice(0, 2), [dirB, 'other']); assert.strictEqual(git(dirB, 'rev-parse', '--abbrev-ref', 'HEAD'), 'other');
    await finish(app, errs);
  });

  test('projclose5: a Save reply of a closed project that lands after the same folder was opened again does not mark the new edits saved', async () => {
    const { app, page, errs } = await start('repo:status');
    const dir = await newProject(app, page, 'late-reopen');
    await addE(page); await nameEntity(page, 'Claim'); await page.keyboard.press('Control+s'); await waitHeld(app, 'repo:status');
    await closeProject(app, page);
    await stub(app, 'showOpenDialog', { canceled: false, filePaths: [path.join(dir, 'late-reopen.adlproj')] }); await cmd(page, 'projectOpen'); await until(page, d => !!repo && repo.dir === d, dir);
    await addE(page); await nameEntity(page, 'Policy'); await until(page, () => document.title.includes('*'));
    await release(app, page, 'repo:status');
    assert.deepStrictEqual(await page.evaluate(() => [repo.dir, M.e.map(e => e.n).includes('Policy'), document.title.includes('*')]), [dir, true, true], 'the reopened project\'s unsaved edit is still unsaved');
    await finish(app, errs);
  });

  test('projclose7: while a branch switch is on its way, the document cannot be switched away from under it, and the reply lands on its own project', async () => {
    const { app, page, errs } = await start('repo:switchBranch');
    const dir = await newProject(app, page, 'switch-doc'); await commitVersion(page, 'Start'); await page.evaluate(() => document.getElementById('ver-close').click());
    await page.evaluate(() => { openDoc(blank(), null); activate(docs[0]); }); assert.strictEqual(await page.evaluate(() => [docs.length, docs.indexOf(curDoc), repo && repo.dir].join()), `2,0,${dir}`);
    await newBranch(page, 'feature'); await page.click('[data-bact=switch][data-b=main]'); await waitHeld(app, 'repo:switchBranch');
    await page.evaluate(() => document.getElementById('ver-close').click());
    assert.strictEqual(await page.evaluate(() => activate(docs[1])), false, 'switching documents waits for the reply');
    assert.match(await page.locator('#toast').textContent(), /Wait for the running command/);
    await release(app, page, 'repo:switchBranch');
    assert.deepStrictEqual(await page.evaluate(() => [docs.indexOf(curDoc), repo.dir, repo.branch]), [0, dir, 'main'], 'the switch landed on the project that asked for it');
    assert.strictEqual(await page.evaluate(() => activate(docs[1])), true, 'and then the other document can be shown');
    await finish(app, errs);
  });

  test('projclose6: Close Project while a branch merge is on its way: the merged model does not reopen the project', async () => {
    const { app, page, errs } = await start('repo:mergeBranch');
    const dir = await newProject(app, page, 'late-merge'); await commitVersion(page, 'Start');
    await newBranch(page, 'feature'); await page.evaluate(() => document.getElementById('ver-close').click());
    await addE(page); await nameEntity(page, 'Claim'); await page.keyboard.press('Control+s'); await until(page, () => !document.title.includes('*'), undefined, 10000);
    await commitVersion(page, 'Add Claim');
    await versionsTab(page, 'branches'); await page.click('[data-bact=switch][data-b=main]'); await until(page, () => repo.branch === 'main' && M.e.length === 0);
    await page.click('[data-vtab=branches]'); await stub(app, 'showMessageBox', { response: 0 }); await page.click('[data-bact=merge][data-b=feature]'); await waitHeld(app, 'repo:mergeBranch');
    assert.strictEqual(git(dir, 'log', '-1', '--format=%s'), 'Add Claim', 'the merge is done in the folder');
    await closeProject(app, page); await release(app, page, 'repo:mergeBranch');
    await stillClosed(page); assert.strictEqual(await page.evaluate(() => M.e.length), 0, 'the merged model was not loaded');
    await finish(app, errs);
  });
};
