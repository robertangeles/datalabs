// Test-only: loaded with `electron -r` before main.js, so even startup dialogs are answerable.
const { dialog, shell } = require('electron');
const q = JSON.parse(process.env.ER_TEST_MSGBOX || '[]');
if (q.length) dialog.showMessageBox = async () => ({ response: q.length > 1 ? q.shift() : q[0] });
// DIAG (temporary, round22): time every IPC call and watch the main event loop for stalls.
if (process.env.ER_E2E_FULL) { const { ipcMain } = require('electron'); const handle = ipcMain.handle.bind(ipcMain); const log = process.__ipclog = [], gaps = process.__gaps = [];
  ipcMain.handle = (ch, fn) => handle(ch, async (...a) => { const t0 = Date.now(); try { return await fn(...a); } finally { log.push([ch, t0, Date.now() - t0]); if (log.length > 400) log.shift(); } });
  let last = Date.now(); setInterval(() => { const n = Date.now(); if (n - last > 250) { gaps.push([last, n - last]); if (gaps.length > 200) gaps.shift(); } last = n; }, 50).unref(); }
// A test never opens a real program: the app asks 'Open the report now?' and the stub answers Open, and xdg-open reaches the person's own desktop session even under xvfb (LibreOffice windows on their screen). The calls are recorded for tests that want to see them.
const opened = process.__opened = [];
shell.openPath = async f => { opened.push(['openPath', f]); return ''; };
shell.showItemInFolder = f => { opened.push(['showItemInFolder', f]); };
shell.openExternal = async u => { opened.push(['openExternal', u]); };
