// Browser tests for Close Project while a git reply is still on its way. A reply that lands after the project closed must not bring it back
// (round23 failed on Windows runners when the commit's reply came in just after Close Project: repo was set again on a blank model, so the
// app said "Project claims" over an Untitled document). ER_TEST_IPC_DELAY (test/stub-dialogs.js) holds a reply back after its work is done,
// which makes that order certain instead of a matter of machine speed.
const assert = require('assert'), cp = require('child_process'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, until, cmd, addE, nameEntity } = require('../helpers');

const HOLD = 1500; // ms a held reply waits; the checks below wait longer than this
const git = (d, ...a) => cp.execFileSync('git', a, { cwd: d, encoding: 'utf8' }).trim();
const newProject = async (app, page, name) => {
  const dir = path.join(tmp(), name); fs.mkdirSync(dir);
  await page.keyboard.press('Control+n'); await until(page, () => document.getElementById('pnew').open); await page.fill('#pn-name', name);
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dir] }); await page.click('#pn-ok'); await until(page, () => !document.getElementById('pnew').open && !!repo);
  return dir;
};
const closedStaysClosed = async page => {
  await cmd(page, 'projectClose'); await until(page, () => !repo && /No project/.test(document.getElementById('status').textContent));
  await new Promise(r => setTimeout(r, HOLD + 700)); // the held reply has landed by now
  assert.deepStrictEqual(await page.evaluate(() => [repo, /No project/.test(document.getElementById('status').textContent), document.title.includes('[')]), [null, true, false], 'the late reply did not reopen the closed project');
};

module.exports = test => {
  test('projclose1: Close Project right after Commit: the version is saved and the project stays closed when the reply comes late', async () => {
    const { app, page } = await launch(tmp(), { env: { ER_TEST_IPC_DELAY: JSON.stringify({ 'repo:commit': HOLD }) } }); const errs = []; page.on('pageerror', e => errs.push(e.message));
    const dir = await newProject(app, page, 'late-commit');
    await addE(page); await nameEntity(page, 'Claim'); await page.keyboard.press('Control+s'); await until(page, () => !document.title.includes('*'), undefined, 10000);
    await cmd(page, 'versions'); await until(page, () => document.getElementById('ver').open);
    await page.fill('#ver-name', 'Ada'); await page.fill('#ver-email', 'ada@example.com'); await page.fill('#ver-msg', 'Add Claim'); await page.click('#ver-commit');
    for (let i = 0; i < 100 && git(dir, 'rev-list', '--count', 'HEAD') !== '2'; i++) await new Promise(r => setTimeout(r, 50));
    assert.strictEqual(git(dir, 'rev-list', '--count', 'HEAD'), '2', 'the version is in the repository'); await page.click('#ver-close');
    await closedStaysClosed(page);
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('projclose2: Close Project while Save is still running: the project stays closed when the save reply comes late', async () => {
    const { app, page } = await launch(tmp(), { env: { ER_TEST_IPC_DELAY: JSON.stringify({ 'repo:status': HOLD }) } }); const errs = []; page.on('pageerror', e => errs.push(e.message));
    await newProject(app, page, 'late-save');
    await addE(page); await nameEntity(page, 'Claim'); await page.keyboard.press('Control+s'); // the reply is held: the document is still dirty
    await stub(app, 'showMessageBox', { response: 0 }); // Discard unsaved changes? -> Discard
    await closedStaysClosed(page);
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
