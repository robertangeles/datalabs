// Shared e2e helpers. Real Electron app; only native dialogs are stubbed (they can't be driven from outside).
const { _electron } = require('playwright-core');
const fs = require('fs'), os = require('os'), path = require('path');
const root = path.join(__dirname, '..');
exports.tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'er-'));

exports.chooseLocal = async (chat, name) => {
  await chat.getByRole('button', { name: /^Model: / }).click();
  const input = chat.getByLabel('Model name');
  await input.fill(name); await input.press('Enter');
};
exports.chooseProvider = async (chat, id) => {
  await chat.getByRole('button', { name: /^Provider: / }).click();
  await chat.locator(`.ai-model-picker button[value="${id}"]`).click();
};
exports.chooseHosted = async (chat, id) => {
  await chat.getByRole('button', { name: /^Model: / }).click();
  const list = chat.getByRole('listbox', { name: 'Model' });
  await list.selectOption(id); await list.press('Enter');
};

// opts.msgbox: queued answers for native message boxes (index of the pressed button).
exports.launch = async (userData, opts = {}) => {
  const env = { ...process.env, ER_USER_DATA: userData, ER_TEST_MSGBOX: JSON.stringify(opts.msgbox || []), ...opts.env };
  delete env.WAYLAND_DISPLAY; // under xvfb-run Electron 45 would otherwise open real windows on the desktop's Wayland compositor; a hard kill of such a client crashed gnome-shell (2026-11-20)
  const app = await _electron.launch({ args: ['--ozone-platform=x11', '-r', path.join(__dirname, 'stub-dialogs.js'), ...(opts.preload ? ['-r', opts.preload] : []), root, ...(opts.args || [])], env });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 1000)); // taller than the real default window: the panel under the canvas would otherwise cover the fixed click positions below
  await page.waitForLoadState('load');
  await page.evaluate(() => document.getElementById('pn').style.setProperty('--pnh', '90px')); // a short panel keeps the tests' fixed click positions on the canvas (the real default is 34% of the window)
  await exports.until(page, () => document.title.includes('–')); // set by the startup flow
  // the foreign key dialog (a name clash, a duplicate or a recursive relationship) answers itself unless a test asks to see it: recursive roles get `parent_<key>`, the rest keep the suggestion
  if (opts.fkAuto !== false) await page.evaluate(() => { const d = document.getElementById('fkdlg'), fire = (el, t) => el.dispatchEvent(new Event(t, { bubbles: true })); new MutationObserver(() => { if (!d.open) return;
    const list = d.querySelector('#fk-list'); // Duplicate Attribute: a role name for every attribute
    if (list) for (const o of [...list.options]) { list.value = o.value; fire(list, 'change'); const r = d.querySelector('input[value=role]'); r.checked = true; fire(r, 'input'); const b = d.querySelector('input[data-n=role]'); b.value = list.dataset.parent + '_' + o.text; fire(b, 'input'); }
    else if (/^Recursive/.test(document.getElementById('fk-title').textContent)) for (const f of d.querySelectorAll('input[data-n=role]')) { f.value = 'parent_' + f.closest('tr').dataset.key; fire(f, 'input'); } // Duplicate Relationship: the blank default unifies
    document.getElementById('fk-ok').click(); }).observe(d, { attributes: true, attributeFilter: ['open'] }); });
  // the Compare wizard's warning for a target file that is not open (OK only) answers itself unless a test asks to see it (opts.notOpenWarning); the tests that look for it count the answers in window.__notOpen
  if (!opts.notOpenWarning) await page.evaluate(() => { const d = document.getElementById('qlm'); window.__notOpen = 0; new MutationObserver(() => { if (d.open && /not currently open/.test(document.getElementById('qlm-text').textContent)) { window.__notOpen++; document.getElementById('qlm-ok').click(); } }).observe(d, { attributes: true, attributeFilter: ['open'] }); });
  // "Do not display this dialog again" is ticked for the "... cannot be undone" questions of macros, layout properties and lineage creation (they are tested in e2e/misc-dialogs.js with opts.undoPrompts)
  if (!opts.undoPrompts) await page.evaluate(() => optsSet({ 'undo.macro': false, 'undo.layprops': false, 'undo.dflow': false, 'undo.srcmodel': false })); // the same keys Help > Options > Undo turns off
  // the context toolbar floats over the diagram above the selection, where the older tests click at fixed spots: off unless a test asks (opts.ctxbar); its own tests are e2e/inspector.js
  if (!opts.ctxbar) await page.evaluate(() => { if (SH && !document.getElementById('ctxbar').hasAttribute('data-off')) CMDS.toggleCtxBar(); });
  if (opts.panel !== false) { if (await page.evaluate(() => document.getElementById('pn').hidden)) await exports.cmd(page, 'toggleProps'); // the setting is remembered between sessions
    await exports.until(page, () => !document.getElementById('pn').hidden); await page.click('#rtabs [data-tab=design]'); } // the panel under the diagram starts hidden; most tests drive it
  return { app, page };
};
// Poll in the page. (page.waitForFunction evals a string, which the app's strict CSP forbids.)
exports.until = async (page, fn, arg, ms = 8000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await page.evaluate(fn, arg)) return; await new Promise(r => setTimeout(r, 50)); }
  throw new Error('timeout waiting for ' + fn);
};
exports.toast = page => page.evaluate(() => (document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent));
// Make the next native dialog return `result` (main process). kind: showOpenDialog|showSaveDialog|showMessageBox
exports.stub = (app, kind, result) => app.evaluate(({ dialog }, [k, r]) => { dialog[k] = async () => r; }, [kind, result]);
// Capture the real preview without adding request-inspection controls to the app.
exports.trackAiPreviews = async app => {
  const state = await app.evaluateHandle(({ ipcMain }) => {
    const channel = 'ai:preview', handler = ipcMain._invokeHandlers.get(channel), state = { overrides: {} };
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (event, input) => {
      const request = { ...input, ...state.overrides }, result = await handler(event, request);
      state.last = { request, result };
      return result;
    });
    return state;
  });
  return overrides => state.evaluate((s, next) => next === undefined ? s.last : void (s.overrides = next), overrides);
};
// Generate Physical Model page 1: the one platform combo lists versions (value: family id, a tab, version name); the default version of a family when ver is omitted.
exports.platform = async (page, fam, ver) => page.selectOption('#pw-platform', { value: `${fam}\t${ver || await page.evaluate(f => pwDefVer(PLAT.family(f)), fam)}` });
exports.titleOf = page => page.evaluate(() => document.title);

// ---- open a ribbon drop-down by its id: go to the tab that holds it (found from the RIBBON data, so a drop-down that changes tab needs no test edit), then open its menu.
// part: '.car' opens the arrow of a split button, '.lb' clicks its face; with no part, a split button opens through its arrow and a plain one through itself.
exports.openDrop = async (page, drop, tab, part) => {
  tab = tab || await page.evaluate(d => { for (const [t, , groups] of SH.RIBBON) for (const [, , items] of groups) for (const it of items) if (it.drop === d) return t; return null; }, drop);
  if (!tab) throw new Error('no ribbon drop-down ' + drop);
  await page.click(`#rtabs [data-tab="${tab}"]`);
  if (part) return page.click(`#bar .rp.on [data-drop=${drop}] ${part}`);
  return page.click(`#bar .rp.on [data-drop=${drop}][data-main] .car, #bar .rp.on [data-drop=${drop}]:not([data-main])`);
};
// ---- the ribbon: a command lives on one tab, so go to its tab first (the pinned commands bar is always visible)
exports.cmd = async (page, name) => {
  if (await page.locator(`#qat [data-qcmd=${name}]`).count()) return page.click(`#qat [data-qcmd=${name}]`);
  const tab = await page.evaluate(n => { const b = document.querySelector(`#bar [data-cmd=${n}]`); return b && b.closest('.rp').dataset.tab; }, name);
  if (!tab) { // a command that lives in a drop-down menu (Select, Import File, Export File): open the menu and click its item
    const at = await page.evaluate(n => { for (const [t, , groups] of SH.RIBBON) for (const [, , items] of groups) for (const it of items) if (it.drop && SH.DROPS[it.drop]) { const items = SH.DROPS[it.drop](), i = items.findIndex(x => x.cmd === n); if (i >= 0) return { t, drop: it.drop, i }; const p = items.findIndex(x => x.sub && x.sub.some(y => y.cmd === n)); if (p >= 0) return { t, drop: it.drop, i: p, child: items[p].sub.find(y => y.cmd === n).label }; } return null; }, name); // (an item inside a submenu: Export File > XML File > ...)
    if (!at) { if (await page.evaluate(n => typeof CMDS[n] === 'function', name)) return page.evaluate(n => CMDS[n](), name); throw new Error('no ribbon command ' + name); } // a command that is not on the ribbon (Auto-Arrange is in the diagram's own menu only)
    await exports.openDrop(page, at.drop, at.t); // (a split button such as Zoom: its arrow opens the menu, its face runs its tool)
    if (at.child) { await page.locator(`.menu .mi[data-i="${at.i}"]`).hover(); return page.locator('.menu .mi', { hasText: at.child }).click(); }
    return page.click(`.menu .mi[data-i="${at.i}"]`);
  }
  await page.click(`#rtabs [data-tab="${tab}"]`); await page.click(`#bar .rp.on [data-cmd=${name}]`);
  if (name === 'new') { await exports.until(page, () => document.getElementById('nm').open); await page.click('#nm-ok'); } // Home > New Model shows Create a New Model first; the tests that only need another blank document accept its default (Draw a new data model). The dialog itself is tested in e2e/new-model.js
};
// Design > Entity (or View): arm the tool, click an empty spot on the diagram, accept the default name, stop the tool. Returns nothing; the new object is selected.
exports.placeObject = async (page, cmdName) => {
  await exports.cmd(page, cmdName);
  const pt = await page.evaluate(() => {
    const r = document.getElementById('cv').getBoundingClientRect();
    for (let i = 0; i < 400; i++) { const x = r.left + 70 + (i % 8) * 130, y = r.top + 60 + Math.floor(i / 8) * 90; if (y > r.bottom - 40) break; const el = document.elementFromPoint(x + 10, y + 10), el2 = document.elementFromPoint(x + 90, y + 10); if (el && el.id === 'cv' && el2 && el2.id === 'cv') return { x, y }; } // (a new box's top-left is the click, so look a little inside it)
    return { x: r.left + 40, y: r.top + 40 };
  });
  await page.mouse.click(pt.x, pt.y); await page.keyboard.press('Enter');
  await exports.cmd(page, 'selectTool');
};
// a new entity is empty; most tests want the usual surrogate key, so this adds `id` (integer, auto-increment) as a person would
exports.addE = async (page, key = 'id') => { await exports.placeObject(page, 'addE'); if (key) await page.evaluate(k => { const e = ent(M, sel); if (!e) return; e.a.push({ id: uid(), n: k, t: 'INTEGER', pk: true, ai: true }); commit(); panel(); }, key); };
exports.addEmpty = page => exports.placeObject(page, 'addE');
exports.addV = page => exports.placeObject(page, 'addV');
const REL_LABEL = { '1:N': 'Non-Identifying, Mandatory Relationship', nonid: 'Non-Identifying, Mandatory Relationship', ident: 'Identifying Relationship', nonido: 'Non-Identifying Optional Relationship', '1:1': 'One-to-One Relationship', one: 'One-to-One Relationship', 'N:M': 'Non-Specific Relationship', nm: 'Non-Specific Relationship', vr: 'View Relationship', x: 'Complete Subtype Group', sx: 'Complete Subtype Group', i: 'Incomplete Subtype Group', si: 'Incomplete Subtype Group' };
// Design > Relationships > (kind): arms the relationship tool
exports.relTool = async (page, kind) => {
  await page.click('#rtabs [data-tab=design]'); await page.click('#bar .rp.on [data-drop=rel]');
  await page.locator('.menu .mi .ml').filter({ hasText: new RegExp(`^${REL_LABEL[kind].replace(/[()]/g, '\\$&')}$`) }).click();
};

// ---- the Relationship Editor: the panel's Edit Relationship… button on the selected relationship, change things on a tab, press OK (one undo step)
exports.editRelationship = async (page, tab, fn) => {
  await page.click('#pn [data-act=redit]'); await exports.until(page, () => document.getElementById('re').open);
  if (tab) await page.click(`#re [data-rt=${tab}]`);
  await fn(); await page.click('#re-ok'); await exports.until(page, () => !document.getElementById('re').open);
};

// ---- the Entity Editor, as a person uses it: the panel's Edit Entity… button on the selected entity, change things, press OK (one undo step)
exports.editEntity = async (page, tab, fn) => {
  await page.click('#pn #ee-open'); await exports.until(page, () => document.getElementById('ee').open);
  if (tab) await page.click(`#ee [data-et=${tab}]`);
  await fn(); await page.click('#ee-ok'); await exports.until(page, () => !document.getElementById('ee').open);
};
// Cancel in the Entity Editor: it asks "Discard all the changes?" once something was edited, so answer Yes when the question appears.
exports.cancelEe = async page => { await page.click('#ee-cancel'); await new Promise(r => setTimeout(r, 150)); if (await page.evaluate(() => document.getElementById('reldel').open)) await page.click('#reldel-yes'); await exports.until(page, () => !document.getElementById('ee').open); };
// The Key Editor on the Entity Editor's Keys tab (grid + dialog): Add…, then Name, Key Type, Logical Only and the Available > Selected columns (names or row numbers); presses its OK.
exports.addKey = async (page, k) => {
  await page.click('#ee [data-kadd]'); await exports.until(page, () => document.getElementById('ke').open);
  if (k.n !== undefined) await page.fill('#ke-n', k.n); if (k.ie) await page.check('#ke [data-ke=ie]'); if (k.lo) await page.check('#ke [data-ke=lo]');
  await exports.pickKeyCols(page, k.cols || []); await page.click('#ke-ok'); await exports.until(page, () => !document.getElementById('ke').open);
};
exports.pickKeyCols = async (page, cols) => { for (const c of cols) { await (typeof c === 'number' ? page.locator('#ke [data-kav]').nth(c) : page.locator('#ke [data-kav]').filter({ has: page.locator('td', { hasText: new RegExp(`^${c}$`) }) })).click(); await page.click('#ke [data-kact=add]'); } };
exports.nameEntity = (page, name) => exports.editEntity(page, 'general', () => page.fill('#ee [data-p=n]', name));
// A column on the Attributes tab: {n, t, nn, uq, pk} (logical view)
exports.addAttribute = (page, s = {}) => exports.editEntity(page, 'attrs', async () => {
  await page.click('#ee [data-nattr]'); const row = page.locator('#ee tr.attr.sel');
  await row.locator('[data-k=n]').fill(s.n || 'column'); if (s.t) await row.locator('[data-k=t]').fill(s.t);
  for (const k of ['nn', 'uq']) if (s[k]) await row.locator(`[data-k=${k}]`).check();
  if (s.pk) await row.locator('[data-k=pk]').click(); // last, and a plain click: in a Logical Order model a new key moves up to just below the last key, so the row is not the last one any more and check() would re-find another row
});
// Everything about one column (the Edit… button on the Attributes tab): fn runs with the attribute editor open; both OKs are pressed.
exports.editAttribute = (page, i, fn) => exports.editEntity(page, 'attrs', async () => {
  await page.locator(`#ee [data-ae="${i}"]`).click(); await exports.until(page, () => document.getElementById('ae').open); await fn(); await page.click('#ae-ok');
});
exports.setTerm = (page, i, text) => exports.editAttribute(page, i, async () => { await page.click('#ae [data-aet="Definition"]'); await page.fill('#ae [data-ap=gt]', text); });

// The default entity display hides datatypes: tests that read types turn the Datatype option on, as a person would (Arrange > Show > Data Types)
exports.showTypes = async page => { if (!(await page.evaluate(() => DISP.types))) await exports.cmd(page, 'toggleTypes'); };

// Arrange > Show > Display Options: answers the "not undoable" question with Yes and waits for the dialog
// Finish in the Generate Reports wizard: a folder that does not exist asks "Create it?"; Yes.
exports.rwFinish = async page => { await page.click('#rw-finish'); await exports.until(page, () => document.getElementById('rw-create').open || document.getElementById('rw-overwrite').open || /Report Generation:/.test(document.getElementById('rw-title').textContent)); if (await page.locator('#rw-create').evaluate(d => d.open)) await page.click('#rw-create-yes'); };
exports.openDisplay = async page => { await exports.cmd(page, 'displayOpts'); if (await page.locator('#uq').evaluate(d => d.open)) await page.click('#uq-yes'); await exports.until(page, () => document.getElementById('dsp').open); };

// Build Database Script: choose the script file on page 1 (the folder button), walk to the end, Finish, close the SQL Generation log window
exports.gdFinishTo = async (app, page, out) => {
  for (let i = 0; i < 3 && !(await page.locator('#gd-pick').count()); i++) await page.click('#gd-back');
  await exports.stub(app, 'showSaveDialog', { canceled: false, filePath: out }); await page.click('#gd-pick'); await exports.until(page, o => document.getElementById('gd-path').value === o, out);
  while (!(await page.locator('#gd-finish').isVisible())) await page.click('#gd-next');
  await page.click('#gd-finish'); await exports.until(page, () => !!document.getElementById('gd-log')); await page.click('#gd-close'); await exports.until(page, () => !document.getElementById('gd').open);
};
// A round that could not run here (a real server it needs is not configured): `throw new Skip(reason)`. The runner (test/e2e.js) prints SKIPPED with the reason and counts it as unverified: it is never a PASS.
exports.Skip = class Skip extends Error {};
