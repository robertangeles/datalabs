// The command palette (Ctrl+K): every ribbon command and drop-down item by name, Enter runs it, grey ones say why and do not run,
// recent commands come first, no match says so, and it works in focus mode.
const assert = require('assert');
const { launch, tmp, stub, cmd } = require('../helpers');

const rows = page => page.locator('#pal-list .pal-i').evaluateAll(l => l.map(li => ({ label: li.querySelector('.pal-l').textContent, where: li.querySelector('.pal-w').textContent, off: li.classList.contains('off'), sel: li.getAttribute('aria-selected') === 'true' })));
const heads = page => page.locator('#pal-list .pal-h').allTextContents();

module.exports = test => {
  test('palette: Ctrl+K finds and runs any command, grey ones say why, recent ones come first, and it works in focus mode', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await page.keyboard.press('Control+k'); assert.ok(await page.locator('#palette').isVisible(), 'Ctrl+K opens it');
    assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'pal-q', 'the search box has the focus');
    const all = await rows(page), ids = await page.evaluate(() => SH.RIBBON.flatMap(t => t[2].flatMap(g => g[2].filter(c => c.cmd).map(c => c.label))));
    assert.ok(ids.every(l => all.some(r => r.label === l)), 'every ribbon command is listed: ' + ids.filter(l => !all.some(r => r.label === l)));
    assert.deepStrictEqual((await heads(page)).slice(0, 3), ['Home', 'Design', 'Arrange'], 'with nothing typed: the commands by tab');
    assert.ok(all.some(r => r.where.startsWith('Arrange > Straighten Lines') && r.label === 'Vertical'), 'drop-down items are listed under their drop-down');
    // type, move, run
    await page.keyboard.type('data types'); let r = await rows(page); assert.strictEqual(r[0].label, 'Data Types'); assert.ok(r[0].sel, 'the first match is selected');
    const types = await page.evaluate(() => DISP.types); await page.keyboard.press('Enter');
    assert.ok(!(await page.locator('#palette').isVisible()), 'Enter closes it'); assert.strictEqual(await page.evaluate(() => DISP.types), !types, 'and runs the command');
    // recent first; the arrow keys move the selection
    await page.keyboard.press('Control+k'); assert.strictEqual((await heads(page))[0], 'Recent'); assert.deepStrictEqual((await rows(page))[0], { label: 'Data Types', where: 'Arrange > Show', off: false, sel: true });
    await page.keyboard.press('ArrowDown'); assert.ok((await rows(page))[1].sel, 'ArrowDown selects the next row');
    // grey: Generate Reports on an empty model is listed, says why, and Enter does not run it
    await page.fill('#pal-q', 'generate reports'); r = await rows(page); assert.ok(r[0].off && /not available now/.test(r[0].where), 'grey, with why: ' + JSON.stringify(r[0]));
    await page.keyboard.press('Enter'); assert.ok(await page.locator('#palette').isVisible(), 'a grey command does not run');
    await page.fill('#pal-q', 'zzzz qqq'); assert.match(await page.textContent('#pal-list'), /No command matches “zzzz qqq”/);
    await page.keyboard.press('Escape'); assert.ok(!(await page.locator('#palette').isVisible()), 'Esc closes it');
    // a click runs a row too: Home > New Model opens the New Model dialog
    await page.keyboard.press('Control+k'); await page.fill('#pal-q', 'new model'); await page.locator('#pal-list .pal-i', { hasText: 'New Model' }).first().click();
    assert.ok(!(await page.locator('#palette').isVisible())); await page.keyboard.press('Escape');
    // focus mode: Ctrl+K is the way to every command, including the one that leaves it
    await page.keyboard.press('F11'); assert.ok(!(await page.locator('#ribbon').isVisible())); await page.keyboard.press('Control+k'); await page.keyboard.type('focus mode'); await page.keyboard.press('Enter');
    assert.ok(await page.locator('#ribbon').isVisible(), 'Focus Mode from the palette leaves focus mode');
    await cmd(page, 'palette'); assert.ok(await page.locator('#palette').isVisible(), 'Help > Search Commands opens it'); await page.keyboard.press('Escape');
    assert.strictEqual(errs.length, 0, errs.join('\n')); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('palette: a drop-down item that runs code (not a named command) runs from the palette as from its menu', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await page.keyboard.press('Control+k'); await page.keyboard.type('small retail model'); await page.keyboard.press('Enter');
    await page.locator('#pnew').waitFor(); assert.ok(!(await page.locator('#palette').isVisible()), 'Home > Examples > Small retail model asks where to make the project');
    await page.keyboard.press('Escape');
    assert.strictEqual(errs.length, 0, errs.join('\n')); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
