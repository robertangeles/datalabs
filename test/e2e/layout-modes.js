// Room for the diagram: the collapsed ribbon (a tab shows its commands over the diagram until one runs), auto-hidden panels (never revealed during a drag),
// focus mode (always left with F11 or its button, dialogs still open), and the stored flags (remembered; a damaged value is the default).
const assert = require('assert');
const { launch, tmp, stub, cmd } = require('../helpers');

const rect = (page, sel) => page.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; }, sel);
const shown = (page, sel) => page.evaluate(s => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== 'none' && !e.closest('[hidden]') && e.getBoundingClientRect().height > 0; }, sel);
const close = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };

module.exports = test => {
  test('layout-modes: collapse the ribbon, a tab shows its commands over the diagram until one runs, and the choice is remembered', async () => {
    const dir = tmp(); let { app, page } = await launch(dir); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const cv0 = await rect(page, '#cv');
    await page.keyboard.press('Control+F1');
    assert.ok(!(await shown(page, '#bar')), 'Ctrl+F1 hides the commands'); assert.strictEqual(await page.getAttribute('#rcollapse', 'aria-pressed'), 'true');
    const cv1 = await rect(page, '#cv'); assert.ok(cv1.t < cv0.t - 50, `the diagram moves up (${cv0.t} -> ${cv1.t})`);
    await page.click('#rtabs [data-tab=arrange]'); assert.ok(await shown(page, '#bar'), 'a tab click shows its commands');
    assert.strictEqual((await rect(page, '#cv')).t, cv1.t, 'over the diagram: nothing below moves');
    const types = await page.evaluate(() => DISP.types); await page.click('#bar .rp.on [data-cmd=toggleTypes]');
    assert.strictEqual(await page.evaluate(() => DISP.types), !types, 'the command ran'); assert.ok(!(await shown(page, '#bar')), 'and the commands folded away');
    await page.click('#rtabs [data-tab=arrange]'); await page.click('#rtabs [data-tab=arrange]'); assert.ok(!(await shown(page, '#bar')), 'the same tab again folds them away');
    await page.click('#rtabs [data-tab=design]'); await page.keyboard.press('Escape'); assert.ok(!(await shown(page, '#bar')), 'Esc folds them away');
    await page.click('#rtabs [data-tab=design]'); await page.mouse.click(cv1.l + 300, cv1.t + 300); assert.ok(!(await shown(page, '#bar')), 'a click on the diagram folds them away');
    await page.click('#rtabs [data-tab=design]'); await page.click('#bar .rp.on [data-drop=select]'); assert.ok(await shown(page, '#bar') && await page.locator('.menu').count() === 1, 'a drop-down keeps them open for its menu');
    await page.locator('.menu .mi:has-text("Select All")').first().click(); assert.ok(!(await shown(page, '#bar')), 'its item runs and they fold away');
    await close(app); ({ app, page } = await launch(dir)); page.on('pageerror', e => errs.push(String(e)));
    assert.ok(await page.evaluate(() => document.getElementById('ribbon').classList.contains('collapsed')), 'still collapsed after a restart'); await page.keyboard.press('Escape'); assert.ok(!(await shown(page, '#bar')));
    await page.dblclick('#rtabs [data-tab=home]'); assert.ok(await shown(page, '#bar') && (await page.getAttribute('#rcollapse', 'aria-pressed')) === 'false', 'a double-click on a tab pins it');
    await page.click('#rcollapse'); assert.ok(!(await shown(page, '#bar')), 'the arrow collapses it'); await cmd(page, 'toggleRibbon'); assert.ok(await shown(page, '#bar'), 'Arrange > Collapse Ribbon pins it again');
    // a damaged stored value is the default (pinned ribbon, panels in place), not "off"
    await page.evaluate(() => { localStorage.setItem('er.ribbon', 'junk'); localStorage.setItem('er.autohide', '{'); localStorage.setItem('er.explorer', ''); }); await page.reload(); await page.waitForLoadState('load');
    assert.ok(await shown(page, '#bar') && await shown(page, '#explorer'), 'damaged flags read as the defaults'); assert.ok(!(await page.evaluate(() => document.body.classList.contains('autohide'))));
    assert.strictEqual(errs.length, 0, errs.join('\n')); await close(app);
  });

  test('layout-modes: auto-hidden panels slide in at the left and bottom edges, never during a drag, and the properties panel still comes when a selection needs it', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await page.evaluate(() => { load({ v: 2, target: 'postgres', views: [], r: [], e: [{ id: 'e1', n: 'Customer', x: 200, y: 120, a: [{ id: 'a1', n: 'Id', t: 'INTEGER', pk: true }] }] }, null, true); draw(); });
    await cmd(page, 'toggleAutoHide'); await page.waitForTimeout(250);
    const main = await rect(page, '#main'), stage = await rect(page, '#stage');
    assert.ok((await rect(page, '#explorer')).r <= main.l + 1, 'the explorer has left the screen'); assert.ok((await rect(page, '#pn')).t >= stage.b - 1, 'the properties panel has left the screen');
    assert.ok(Math.abs((await rect(page, '#cv')).l - main.l) <= 1, 'the diagram takes the explorer\'s place');
    const mid = main.t + main.h / 2, slid = async () => { await page.waitForTimeout(250); return (await rect(page, '#explorer')).l >= main.l - 1; };
    await page.mouse.move(main.l + 400, mid); await page.mouse.move(main.l + 1, mid); assert.ok(await slid(), 'the left edge brings the explorer');
    { const e = await rect(page, '#explorer'); assert.ok(e.t >= main.t - 0.5 && e.b <= main.b + 0.5, `it slides in beside the diagram, not over the ribbon or the status bar (${e.t}-${e.b} in ${main.t}-${main.b})`); }
    // a right-click in it opens its menu and it stays for that menu
    await page.mouse.move(main.l + 60, mid); await page.locator('#explorer .ex-row', { hasText: 'Customer' }).first().click({ button: 'right' });
    assert.ok(await page.locator('.menu').count() === 1 && await slid(), 'its menu opens and it stays'); await page.keyboard.press('Escape');
    await page.mouse.move(main.l + 200, mid); await page.mouse.move(main.l + 700, mid); assert.ok(!(await slid()), 'leaving it sends it away');
    await page.mouse.move(main.l + 500, mid); await page.mouse.down(); await page.mouse.move(main.l + 1, mid, { steps: 5 }); assert.ok(!(await slid()), 'a drag that reaches the edge reveals nothing'); await page.mouse.up();
    await page.mouse.move(stage.l + 400, stage.b - 100); await page.mouse.move(stage.l + 400, stage.b - 1); await page.waitForTimeout(250); assert.ok((await rect(page, '#pn')).t < stage.b - 50, 'the bottom edge brings the properties panel');
    await page.mouse.move(stage.l + 400, stage.t + 40); await page.waitForTimeout(250); assert.ok((await rect(page, '#pn')).t >= stage.b - 1, 'leaving it sends it away');
    await page.evaluate(() => document.dispatchEvent(new Event('er-need-panel'))); await page.waitForTimeout(250);
    assert.ok((await rect(page, '#pn')).t < stage.b - 50 && await page.evaluate(() => document.body.classList.contains('autohide')), 'a selection that needs the panel brings it, auto-hide stays on');
    await page.mouse.move(stage.l + 300, stage.t + 60); await page.mouse.move(stage.l + 500, stage.t + 90); await page.waitForTimeout(250); assert.ok((await rect(page, '#pn')).t < stage.b - 50, 'and it stays while the pointer moves over the diagram');
    await page.mouse.click(stage.l + 600, stage.t + 60); await page.waitForTimeout(250); assert.ok((await rect(page, '#pn')).t >= stage.b - 1, 'a click elsewhere sends it away');
    await page.keyboard.press('F2'); await page.waitForTimeout(250); assert.ok((await rect(page, '#explorer')).l >= main.l - 1, 'F2 (focus the explorer) brings it too');
    await page.mouse.move(main.l + 600, mid); await page.mouse.move(main.l + 700, mid + 20); assert.ok(await slid(), 'and it stays while it has the keyboard focus');
    await page.mouse.click(main.l + 700, mid); assert.ok(!(await slid()), 'a click elsewhere sends it away');
    await cmd(page, 'toggleAutoHide'); await page.waitForTimeout(250); assert.ok((await rect(page, '#explorer')).l >= main.l - 1 && (await rect(page, '#cv')).l > main.l + 100, 'off again: the panels are back in place');
    assert.strictEqual(errs.length, 0, errs.join('\n')); await close(app);
  });

  test('layout-modes: focus mode shows only the diagram, dialogs still open in it, and F11 or its button always brings everything back', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const parts = ['#ribbon', '#explorer', '#pn', '#status', '#doctabs', '#docbar'], vis = () => Promise.all(parts.map(s => shown(page, s)));
    const before = await vis(); assert.ok(before.every(Boolean), 'everything is shown to start with: ' + before);
    await page.keyboard.press('F11'); assert.deepStrictEqual(await vis(), parts.map(() => false), 'F11 hides every control');
    assert.ok(await shown(page, '#focus-exit') && await page.evaluate(() => document.activeElement.id === 'focus-exit'), 'the exit button is shown and focused');
    const cv = await rect(page, '#cv'), win = await page.evaluate(() => [innerWidth, innerHeight]); assert.ok(cv.w >= win[0] - 2 && cv.h >= win[1] - 60, `the diagram fills the window (${cv.w}x${cv.h} of ${win})`);
    await page.evaluate(() => CMDS.keys()); assert.ok(await page.locator('#keys').isVisible(), 'a dialog opens in focus mode');
    await page.keyboard.press('F11'); assert.deepStrictEqual(await vis(), before, 'F11 works with a dialog open'); await page.keyboard.press('Escape');
    await cmd(page, 'toggleFocus'); assert.ok(!(await shown(page, '#ribbon')), 'Arrange > Focus Mode turns it on'); await page.click('#focus-exit'); assert.deepStrictEqual(await vis(), before, 'the button brings everything back');
    assert.strictEqual(errs.length, 0, errs.join('\n')); await close(app);
  });
};
