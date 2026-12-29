// Test-only: loaded with `electron -r` before main.js, so even startup dialogs are answerable.
const { dialog, shell } = require('electron');
// Keep a real profile across two synthetic versions without editing the shipped terms table.
if (process.env.ER_TEST_LOCAL_TERMS || process.env.ER_TEST_CLOUD_TERMS) {
  const file = require.resolve('../ai-providers.js'), providers = require(file);
  const table = { ...providers.PROVIDER_TERMS, ...JSON.parse(process.env.ER_TEST_CLOUD_TERMS || '{}') };
  if (process.env.ER_TEST_LOCAL_TERMS) table.local = { ...table.local, ...JSON.parse(process.env.ER_TEST_LOCAL_TERMS) };
  require.cache[file].exports = { ...providers, PROVIDER_TERMS: table,
    // Exercise dormant Meta consent without enabling its transport target.
    isProviderSelectable: (...args) => (process.env.ER_TEST_META_CONSENT === '1' && args[0] === 'meta') || providers.isProviderSelectable(...args),
  };
}
// Count Node client sockets before startup, including attempts that never reach a provider.
if (process.env.ER_TEST_COUNT_CLIENT_SOCKETS === '1') {
  process.__clientSockets = 0;
  require('node:diagnostics_channel').channel('net.client.socket').subscribe(() => { process.__clientSockets++; });
}
const q = JSON.parse(process.env.ER_TEST_MSGBOX || '[]');
if (q.length) dialog.showMessageBox = async () => ({ response: q.length > 1 ? q.shift() : q[0] });
// ER_TEST_IPC_DELAY {"<channel>": ms | "gate"}: that handler does its work, then its reply waits before it reaches the page (a reply that lands
// after the person has moved on, as on a slow machine). ms: a fixed wait. "gate": the reply waits until the test calls process.__ipcRelease(channel)
// (app.evaluate); process.__ipcHeld[channel] counts replies done and waiting, process.__ipcSent[channel] replies let go. Used by test/e2e/project-close.js.
// __ipcGate toggles future holds on a wrapped handler and __ipcCalls counts all its invocations, even with the gate off.
{ const hold = JSON.parse(process.env.ER_TEST_IPC_DELAY || '{}');
  if (Object.keys(hold).length) { const { ipcMain } = require('electron'); const handle = ipcMain.handle.bind(ipcMain);
    process.__ipcGate = (ch, enabled) => { hold[ch] = enabled ? 'gate' : 0; };
    const calls = process.__ipcCalls = {};
    const held = process.__ipcHeld = {}, sent = process.__ipcSent = {}, gates = {};
    process.__ipcRelease = ch => { const g = gates[ch] || []; delete gates[ch]; g.forEach(f => f()); return g.length; };
    const wait = ch => (hold[ch] === 'gate' ? new Promise(res => (gates[ch] = gates[ch] || []).push(res)) : new Promise(res => setTimeout(res, hold[ch])));
    ipcMain.handle = (ch, fn) => handle(ch, hold[ch] ? async (...a) => { calls[ch] = (calls[ch] || 0) + 1; const r = await fn(...a); if (!hold[ch]) return r; held[ch] = (held[ch] || 0) + 1; await wait(ch); held[ch]--; sent[ch] = (sent[ch] || 0) + 1; return r; } : fn); } }
// The offline visual runner attaches to renderer CDP only; read its synthetic previews from the disposable profile.
if (process.env.ER_TEST_VR_PREVIEW === '1') {
  const { ipcMain } = require('electron'), fs = require('node:fs');
  const file = require('node:path').join(process.env.ER_USER_DATA, 'vr-ai-preview.json');
  const handle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (ch, fn) => handle(ch, ch === 'ai:preview' ? async (event, request) => {
    const result = await fn(event, request);
    fs.writeFileSync(file, JSON.stringify({ mode: request?.mode, body: result.body }), {
      mode: 0o600, flag: fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | fs.constants.O_NOFOLLOW,
    });
    return result;
  } : fn);
}
// A test never opens a real program: the app asks 'Open the report now?' and the stub answers Open, and xdg-open reaches the person's own desktop session even under xvfb (LibreOffice windows on their screen). The calls are recorded for tests that want to see them.
const opened = process.__opened = [];
shell.openPath = async f => { opened.push(['openPath', f]); return ''; };
shell.showItemInFolder = f => { opened.push(['showItemInFolder', f]); };
shell.openExternal = async u => { opened.push(['openExternal', u]); };
