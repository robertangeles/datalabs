// Test-only: loaded with `electron -r` before main.js, so even startup dialogs are answerable.
const { dialog, shell } = require('electron');
const q = JSON.parse(process.env.ER_TEST_MSGBOX || '[]');
if (q.length) dialog.showMessageBox = async () => ({ response: q.length > 1 ? q.shift() : q[0] });
// A test never opens a real program: the app asks 'Open the report now?' and the stub answers Open, and xdg-open reaches the person's own desktop session even under xvfb (LibreOffice windows on their screen). The calls are recorded for tests that want to see them.
const opened = process.__opened = [];
shell.openPath = async f => { opened.push(['openPath', f]); return ''; };
shell.showItemInFolder = f => { opened.push(['showItemInFolder', f]); };
shell.openExternal = async u => { opened.push(['openExternal', u]); };
