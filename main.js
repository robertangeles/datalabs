// @ts-check
const { app, BrowserWindow, Menu, dialog, ipcMain, safeStorage, screen, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { validate, migratePlatforms, CONTROL, cleanMacroView } = require('./model.js');
const dbm = require('./db.js');
const { schemaToModel } = require('./reverse.js');
const gitm = require('./git.js');
const REPO = require('./repo.js');
const CMP = require('./compare.js');
const OPTS = require('./options-store.js');
const { offThread } = require('./offthread.js');

// Tests point userData at a temp dir (they run under xvfb; a never-shown window crashes Chromium on datalist popups).
if (process.env.ER_USER_DATA) app.setPath('userData', process.env.ER_USER_DATA);
// No page of this app uses the network on Chromium's side: refuse every DNS lookup there (a macro could otherwise smuggle data out in a host name).
// Node's own networking (databases, git) is separate and unaffected.
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND');
const dataFile = n => path.join(app.getPath('userData'), n);

const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; } };
// Write-then-rename so a crash mid-save never leaves a truncated model.
const writeAtomic = (f, text) => { const t = f + '.tmp'; fs.writeFileSync(t, text); fs.renameSync(t, f); };

// ---- Help > Options (options-store.js): per user, validated on every read; a missing or corrupt file means the defaults ----
const options = () => OPTS.clean(readJson(dataFile('options.json'), null));
const usableDir = d => { try { return isStr(d) && path.isAbsolute(d) && fs.statSync(d).isDirectory() ? d : null; } catch { return null; } };
// ---- recent files ----
const recents = () => readJson(dataFile('recent.json'), []).filter(p => typeof p === 'string' && fs.existsSync(p));
function pushRecent(p) { writeAtomic(dataFile('recent.json'), JSON.stringify([p, ...recents().filter(x => x !== p)].slice(0, 10))); }

// ---- documents: the page holds several; it reports each one's unsaved state, file and project folder here (only ever compared, never used to reach a file) ----
const openDocs = new Map(); // docId -> {dirty, path, dir}
/** @type {(id: string) => void} */
let closeAiDoc = () => {}; // the AI preview's hook: closing a document forgets its assistant session
const isDocId = s => typeof s === 'string' && /^[\w-]{1,64}$/.test(s); // a document id is part of a recovery file name
const anyDirty = () => [...openDocs.values()].some(d => d.dirty);
const realOf = p => { try { return fs.realpathSync(p); } catch { return p; } };
/** @param {{ path?: string, dir?: string }} where */
function docHolding({ path: p, dir }) { for (const [id, d] of openDocs) if ((p && d.path && realOf(d.path) === realOf(p)) || (dir && d.dir && realOf(d.dir) === realOf(dir))) return id; return null; } // the document that already has this file (or project folder), if any

function loadModelFile(p) {
  let M;
  try { M = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return { error: 'Cannot read ' + p + ': ' + e.message }; }
  const notes = M && typeof M === 'object' ? migratePlatforms(M) : []; // a database version past its vendor's end of life moves to the family's oldest remaining one (notes: what changed)
  const err = validate(M);
  if (err) return { error: err };
  pushRecent(p);
  const already = docHolding({ path: p });
  return { path: p, model: M, notes, ...(already ? { already } : {}) }; // already: opening a file that is open shows that document
}

// Example models: .erm files and .json files in the chosen folder and the folders under it (two levels), never following links.
function listExamples() {
  const st = readJson(dataFile('settings.json'), {}), dir = isStr(st.examplesDir) && fs.existsSync(st.examplesDir) && fs.statSync(st.examplesDir).isDirectory() ? st.examplesDir : null;
  if (!dir) return { dir: null, files: [] };
  const files = [];
  const walk = (d, depth) => { let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const n of ents) { if (files.length >= 300) return; if (n.isFile() && /\.(erm|json)$/i.test(n.name) && !n.name.startsWith('.')) files.push({ name: path.relative(dir, path.join(d, n.name)).split(path.sep).join('/'), size: fs.statSync(path.join(d, n.name)).size }); else if (n.isDirectory() && depth < 2 && !n.name.startsWith('.')) walk(path.join(d, n.name), depth + 1); } };
  walk(dir, 0); files.sort((a, b) => a.name.localeCompare(b.name));
  return { dir, files };
}

// ---- macros. User JavaScript runs ONLY in a hidden, sandboxed window (no Node, no preload, no network, no files, no popups) that is destroyed
// afterwards. It gets a copy of the model through executeJavaScript and hands text back; everything it returns is parsed and validated here.
const MACRO = { ms: 10000, code: 100000, bytes: 30 * 1024 * 1024, saved: 200 };
const MACRO_URLS = new Set(['automation-host.html', 'model.js', 'denormalize.js', 'dictionary.js', 'platforms.js', ...fs.readdirSync(path.join(__dirname, 'platforms')).filter(f => /^[\w-]+\.js$/.test(f)).map(f => 'platforms/' + f), 'typemap.js', 'ddl.js', 'lineage.js', 'automation.js', 'automation-host.js'].map(f => pathToFileURL(path.join(__dirname, f)).href)); // the only things that window may load
let macroBusy = false, macroView = {}; // macroView: what the last run asked of the page (zoom, display options, selection); the page collects it once, right after the run (macro:view)
async function runMacro(code, model) {
  const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, devTools: false, spellcheck: false, partition: 'macro-' + crypto.randomUUID() } });
  const wc = w.webContents, ses = wc.session;
  let timer;
  try {
    ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !MACRO_URLS.has(d.url) })); // belt and braces: the page's CSP already forbids every load
    ses.setPermissionRequestHandler((_w, _p, cb) => cb(false));
    wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp'); // CSP and the request filter do not see WebRTC (STUN/TURN carry text), so cut it off here and below
    await ses.setProxy({ proxyRules: 'socks5://127.0.0.1:9' }); // nothing listens there: whatever slips past everything else has no route out (file: loads do not use it)
    wc.on('will-navigate', e => e.preventDefault());
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    await w.loadFile(path.join(__dirname, 'automation-host.html'));
    const gone = new Promise(res => wc.once('render-process-gone', () => res({ ok: false, error: 'The automation script crashed its sandbox (probably out of memory).' })));
    const late = new Promise(res => { timer = setTimeout(() => res({ ok: false, error: `The automation script ran longer than ${MACRO.ms / 1000} seconds and was stopped.` }), MACRO.ms); });
    const job = wc.executeJavaScript(`window.__runMacro(${JSON.stringify({ code, model })})`).then(text => {
      if (typeof text !== 'string' || text.length > MACRO.bytes) return { ok: false, error: 'The automation script returned too much data.' };
      try { return JSON.parse(text); } catch { return { ok: false, error: 'The automation script returned something unreadable.' }; }
    }, e => ({ ok: false, error: 'The automation script could not run: ' + String((e && e.message) || e).slice(0, 200) }));
    const r = await Promise.race([job, gone, late]);
    if (!w.isDestroyed()) w.destroy(); // done with the macro's world before looking at what it returned
    if (!r || r.ok !== true) return { error: String((r && r.error) || 'The automation script failed.').slice(0, 500) };
    const bad = validate(r.model); // whatever came back is only a proposal
    if (bad) return { error: 'The automation script left the model invalid, so nothing was changed: ' + bad };
    const log = Array.isArray(r.log) ? r.log.filter(l => typeof l === 'string').slice(0, 1000).map(l => l.slice(0, 2000)) : [];
    macroView = cleanMacroView(r.view);
    return { model: r.model, log, out: typeof r.out === 'string' ? r.out.slice(0, 5e6) : '' };
  } catch (e) {
    return { error: 'The automation script could not run: ' + String((e && e.message) || e).slice(0, 200) };
  } finally { clearTimeout(timer); if (!w.isDestroyed()) w.destroy(); }
}
const macroName = s => typeof s === 'string' && s.trim().length > 0 && s.length <= 80 && !CONTROL.test(s);
const savedMacros = () => { const l = readJson(dataFile('macros.json'), []); return Array.isArray(l) ? l.filter(m => m && /^[\w-]{1,64}$/.test(m.id) && macroName(m.name) && typeof m.code === 'string' && m.code.length <= MACRO.code).slice(0, MACRO.saved) : []; };
const keepMacros = l => { writeAtomic(dataFile('macros.json'), JSON.stringify(l)); return l; };

const FILTERS = [{ name: 'ER model', extensions: ['erm'] }];
// Options > Directories: where the model dialogs start: the folder of the last model used when "Use last used directory" is ticked and there is one, else the Models folder (when neither, the system's own choice).
const modelsDefault = () => { const o = options(), last = o['dir.useLast'] && recents()[0] ? usableDir(path.dirname(recents()[0])) : null, d = last || usableDir(o['dir.models']); return d ? { defaultPath: d } : {}; };
let win, closing = false, closeTimer = null, inflight = 0, fallbackOpen = false;
// The page answers a close request with closeNow or closeAbort, asking its own questions on the way. CLOSE_WAIT_MS measures the PAGE'S SILENCE only: the timer is stopped while any page request is being served (a native question
// the user is still reading, a save dialog) and starts again from the end of each one, so it only runs while the page says nothing. The env var is for tests.
const CLOSE_WAIT_MS = Number(process.env.ER_CLOSE_WAIT_MS) || 10000;
const endClose = () => { closing = false; clearTimeout(closeTimer); closeTimer = null; };
function armClose() {
  clearTimeout(closeTimer); closeTimer = null;
  if (!closing || inflight || fallbackOpen) return;
  closeTimer = setTimeout(closeSilent, CLOSE_WAIT_MS);
}
// A page that hangs would leave the window unclosable: ask once here, and only when unsaved work was last reported (the page's last recovery write survives for the next start).
async function closeSilent() {
  closeTimer = null; if (!closing || win.isDestroyed()) return;
  if (!anyDirty()) { openDocs.clear(); return win.close(); }
  fallbackOpen = true;
  const r = await dialog.showMessageBox(win, { type: 'question', buttons: ['Close without saving', 'Cancel'], defaultId: 1, cancelId: 1, message: 'Save changes before closing?', detail: 'The window is not responding, so it cannot save. Closing now drops unsaved changes; unsaved work found at the next start is offered back.' });
  fallbackOpen = false; if (win.isDestroyed()) return;
  if (r.response === 0) { openDocs.clear(); win.close(); } else endClose();
}

// ---- IPC: every channel validates its arguments; the renderer is never trusted with a path it did not get from a dialog or the recent list ----
const sqlPicked = new Set(); // script files the person chose in the Build Database Script save dialog (that dialog already asked about replacing them)
const rdfPicked = new Set(); // files the person chose in the RDF export's save dialog (that dialog already asked about replacing them)
const reportPicked = new Map(); // folders the person chose in the folder dialog (Generate Reports, Compare scripts, logs): resolved path -> its real path then
const RUNNABLE = /\.(bat|cmd|exe|com|ps1|sh|desktop|lnk|jar|msi|scr|vbs|hta|js|jse|vbe|wsf|reg|url|pif|cpl|msc|command|app|appimage|run|dll)$/i; // a report is .htm/.rtf/.txt/.sql and images: a name that starts something is never written or opened
function realAncestorIsLiteral(p) { for (let q = path.resolve(p); ; q = path.dirname(q)) { try { return fs.realpathSync(q) === q; } catch { if (path.dirname(q) === q) return false; } } } // the nearest part of p that exists is not (inside) a link
// A shared project can carry links (exports/ or a file in it): nothing is written through one inside the project. A file picked outside the project is not checked.
function linkInProject(p) {
  const rel = repoDir ? path.relative(repoDir, path.resolve(p)) : '';
  if (!rel || path.isAbsolute(rel) || rel.split(path.sep)[0] === '..') return false;
  let q = repoDir;
  return rel.split(path.sep).some(part => { q = path.join(q, part); try { return fs.lstatSync(q).isSymbolicLink(); } catch { return false; } });
}
const LINKED = 'The file or its folder is a link to another place, so nothing was written.';
function writeExport(file, data) { if (linkInProject(file)) throw new Error(LINKED); fs.writeFileSync(file, data); }
// A file the page just wrote: the person is asked first, and one that could run is only shown in its folder.
async function openWritten(file) {
  if (RUNNABLE.test(file)) { shell.showItemInFolder(file); return; }
  const r = await dialog.showMessageBox(win, { type: 'question', buttons: ['Open', 'Do not open'], defaultId: 1, cancelId: 1, message: 'Open the report now?', detail: file });
  if (r.response === 0) await shell.openPath(file);
}
const isStr = s => typeof s === 'string' && s.length > 0 && s.length < 4096;
const pickedModels = new Map(); // path -> sha256 of the text 'file:pick' read
const sha256 = t => crypto.createHash('sha256').update(t).digest('hex');
// Renderer payloads are untrusted, so `any`: each handler validates its own argument.
/** @type {Record<string, (arg?: any) => Promise<any>>} */
const handlers = {
  'options:get': async () => options(),
  'options:set': async v => { // refused, not repaired: the page validated what it sends
    const bad = OPTS.invalid(v); if (bad.length) return { error: 'Not saved: invalid options ' + bad.slice(0, 5).join(', ') };
    const c = { ...OPTS.clean(v), ...OPTS.aiPart(options()) }; try { writeAtomic(dataFile('options.json'), JSON.stringify(c)); } catch (e) { return { error: 'Cannot save the options: ' + e.message }; } return c;
  },
  'file:open': async () => {
    const r = await dialog.showOpenDialog(win, { filters: FILTERS, properties: ['openFile'], ...modelsDefault() });
    return r.canceled ? null : loadModelFile(r.filePaths[0]);
  },
  'file:openRecent': async p => (isStr(p) && recents().includes(p) ? loadModelFile(p) : { error: 'Not a recent file' }),
  'file:save': async ({ path: p, model, saveAs }) => {
    const err = validate(model);
    if (err) return { error: err };
    if (!saveAs && p && !recents().includes(p)) p = null; // unknown path -> ask the user
    if (!p || saveAs) {
      const r = await dialog.showSaveDialog(win, { filters: FILTERS, defaultPath: p || path.join(modelsDefault().defaultPath || '', 'model.erm') });
      if (r.canceled) return null;
      p = r.filePath.endsWith('.erm') ? r.filePath : r.filePath + '.erm';
    }
    try { writeAtomic(p, JSON.stringify(model, null, 1)); } catch (e) { return { error: 'Cannot save: ' + e.message }; }
    pushRecent(p);
    return { path: p };
  },
  'file:export': async ({ name, text }) => {
    if (!isStr(name) || typeof text !== 'string') return { error: 'bad export' };
    const r = await dialog.showSaveDialog(win, { defaultPath: exportDefault(name) });
    if (r.canceled) return null;
    try { writeExport(r.filePath, text); } catch (e) { return { error: e.message }; }
    return { path: r.filePath };
  },
  // Quick Launch files (quicklaunch.js): our own JSON, one extension per wizard. The page never names a path: the dialogs do. They start in Options > Directories > Quick Launch.
  'ql:save': async ({ ext, name, text } = {}) => {
    if (!QL_FILES[ext] || typeof text !== 'string' || text.length > 1048576) return { error: 'bad Quick Launch file' };
    const dir = usableDir(options()['dir.quicklaunch']), base = isStr(name) && /^[\w .()-]{1,60}$/.test(name) ? name : 'quick launch';
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(dir || '', `${base}.${ext}`), filters: [{ name: QL_FILES[ext], extensions: [ext] }] });
    if (r.canceled) return null;
    try { fs.writeFileSync(r.filePath, text); } catch (e) { return { error: e.message }; }
    return { path: r.filePath };
  },
  'ql:open': async ({ ext } = {}) => {
    if (!QL_FILES[ext]) return { error: 'bad Quick Launch file' };
    const dir = usableDir(options()['dir.quicklaunch']), r = await dialog.showOpenDialog(win, { ...(dir ? { defaultPath: dir } : {}), properties: ['openFile'], filters: [{ name: QL_FILES[ext], extensions: [ext] }, { name: 'All files', extensions: ['*'] }] });
    if (r.canceled) return null;
    try { const f = r.filePaths[0]; if (fs.statSync(f).size > 1048576) return { error: 'The file is larger than 1 MB.' }; return { text: fs.readFileSync(f, 'utf8'), path: f }; } catch (e) { return { error: 'Cannot read the file: ' + e.message }; }
  },
  // Several generated files at once (one SQL script per physical model): into the project's exports folder, or a folder the user picks.
  'file:exportMany': async ({ files } = {}) => {
    // a name is a file name, or `Folder/file.sql` (Generate Database to multiple files): each part a plain name, never . or .. or a path
    const plain = n => isStr(n) && n.length <= 120 && n === path.basename(n) && n !== '.' && n !== '..' && !/[\\/:*?"<>|\u0000-\u001f]/.test(n), okName = n => isStr(n) && n.split('/').length <= 2 && n.split('/').every(plain);
    if (!Array.isArray(files) || !files.length || files.length > 5000 || !files.every(f => f && okName(f.name) && typeof f.text === 'string')) return { error: 'bad export' };
    let dir = repoDir && path.join(repoDir, 'exports');
    try {
      if (dir) fs.mkdirSync(dir, { recursive: true });
      else { const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] }); if (r.canceled) return null; dir = r.filePaths[0]; }
      if (fs.realpathSync(dir) !== path.resolve(dir)) return { error: 'The folder is a link to another place, so nothing was written.' };
      const notFile = q => { try { return !fs.lstatSync(q).isFile(); } catch { return false; } }, notDir = q => { try { return !fs.lstatSync(q).isDirectory(); } catch { return false; } }; // a link, or the wrong kind of thing, is never followed
      for (const f of files) { const parts = f.name.split('/'); if ((parts.length > 1 && notDir(path.join(dir, parts[0]))) || notFile(path.join(dir, ...parts))) return { error: `${f.name} is a link or not an ordinary file, so nothing more was written.` }; }
      for (const f of files) { const parts = f.name.split('/'); if (parts.length > 1) fs.mkdirSync(path.join(dir, parts[0]), { recursive: true }); fs.writeFileSync(path.join(dir, ...parts), f.text); }
    } catch (e) { return { error: e.message }; }
    return { dir, count: files.length };
  },
  // Pick a model file to compare against: validated like Open, but it does not become the current file or a recent file.
  'file:pick': async () => {
    const r = await dialog.showOpenDialog(win, { filters: FILTERS, properties: ['openFile'] });
    if (r.canceled) return null;
    let M, text;
    try { text = fs.readFileSync(r.filePaths[0], 'utf8'); M = JSON.parse(text); } catch (e) { return { error: 'Cannot read ' + r.filePaths[0] + ': ' + e.message }; }
    const notes = M && typeof M === 'object' ? migratePlatforms(M) : [], err = validate(M);
    if (err) return { error: err };
    if (pickedModels.size >= 20) pickedModels.delete(pickedModels.keys().next().value);
    pickedModels.set(r.filePaths[0], sha256(text)); // the Compare and Merge wizard may write this file back, but only if it is still exactly this text
    return { path: r.filePaths[0], model: M, notes };
  },
  // Merge into Target (Compare and Merge): the new text of a model file the user picked in the wizard. Only such a file, and only if it is unchanged since it was picked;
  // the model is checked again here; compare.js writeTarget makes the backup and the atomic write.
  'file:mergeWrite': async ({ path: p, model, backup, open } = {}) => {
    if (!isStr(p) || !pickedModels.has(p)) return { error: 'That file was not chosen in the wizard; nothing was written.' };
    const err = validate(model); if (err) return { error: err };
    try { if (isStr(open) && fs.realpathSync(open) === fs.realpathSync(p)) return { error: 'That is the open model: use Merge into Current; nothing was written.' }; } catch {}
    const text = JSON.stringify(model, null, 1), r = CMP.writeTarget({ fs, path, sha: sha256 }, p, text, { backup: backup === true, expect: pickedModels.get(p) });
    if (r.error) return r;
    pickedModels.set(p, r.sha); return { path: r.path, backup: r.backup };
  },
  // Reports: the page builds the HTML (escaped, CSP-locked); main writes it, or prints it to PDF in a script-less hidden window.
  'report:save': async ({ html, kind } = {}) => {
    if (typeof html !== 'string' || html.length > 40 * 1024 * 1024 || !['html', 'pdf'].includes(kind)) return { error: 'bad report' };
    const r = await dialog.showSaveDialog(win, { defaultPath: exportDefault(`model-report.${kind}`), filters: [{ name: kind.toUpperCase(), extensions: [kind] }] });
    if (r.canceled) return null;
    try { writeExport(r.filePath, kind === 'pdf' ? await htmlToPdf(html) : html); } catch (e) { return { error: 'Cannot save the report: ' + e.message }; }
    return { path: r.filePath };
  },
  // ---- Generate Reports: the page builds every file (HTML pages are escaped and CSP-locked there); main only writes them under the chosen folder, after checking each name.
  'report:dir': async () => ({ dir: repoDir ? path.join(repoDir, 'exports', 'Reports') : path.join(options()['dir.reports'] || app.getPath('documents'), 'Archos DataLabs Reports') }), // the Options > Directories > Reports folder holds the report folders (a new one per run is not overwritten by default)
  'report:pickDir': async () => { const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] }); if (r.canceled) return null; reportPicked.set(path.resolve(r.filePaths[0]), realOf(r.filePaths[0])); return { dir: r.filePaths[0] }; },
  // Same policy as sql:write / rdf:write: the default folder, a folder chosen in the folder dialog, or a typed folder the person approves in a native question the page cannot answer. A file that was not chosen is never replaced
  // ('wx': only a chosen folder allows overwrite:true), links are never followed, a name that could run is refused, and `open` is a file this call wrote, opened only after a native question (and revealed instead when it could run).
  'report:write': async ({ dir, files, overwrite, open, probe } = {}) => {
    if (probe === true) return isStr(dir) && path.isAbsolute(dir) ? { exists: fs.existsSync(dir) } : { error: 'bad report' }; // the wizard asks about an existing or missing folder before it writes
    const NAME = /^(?:[\w-][\w.-]{0,80}\/)?[\w][\w.-]{0,100}$/; // one optional sub folder (Content, Images), then a plain file name
    if (!isStr(dir) || !path.isAbsolute(dir) || !Array.isArray(files) || !files.length || files.length > 5000 || !files.every(f => f && typeof f.path === 'string' && NAME.test(f.path) && !f.path.includes('..') && (typeof f.text === 'string' || (typeof f.b64 === 'string' && /^[A-Za-z0-9+/]*={0,2}$/.test(f.b64)))) || (open && !(isStr(open) && NAME.test(open)))) return { error: 'bad report' };
    if (files.some(f => RUNNABLE.test(f.path))) return { error: 'A report never has a file name like that (it could run something), so nothing was written.' };
    let bytes = 0; for (const f of files) bytes += (f.text !== undefined ? f.text : f.b64).length; if (bytes > 200 * 1024 * 1024) return { error: 'The report is too large.' }; // an empty script (the modify script of a flag-only comparison) is a file of 0 bytes
    const target = path.resolve(dir), def = path.resolve((await handlers['report:dir']()).dir), chosen = reportPicked.has(target), inDef = !path.relative(def, target).startsWith('..') && !path.isAbsolute(path.relative(def, target));
    try {
      if (fs.existsSync(dir) && !overwrite) return { exists: true };
      if (!chosen && !inDef) { // a typed folder elsewhere: only the person can approve it
        const r = await dialog.showMessageBox(win, { type: 'question', buttons: ['Save', 'Cancel'], defaultId: 1, cancelId: 1, message: 'Save the report files here?', detail: target });
        if (r.response !== 0) return { canceled: true };
      }
      if (chosen) { let st = null; try { st = fs.lstatSync(target); } catch { /* gone: made below */ } if (st && (!st.isDirectory() || realOf(target) !== reportPicked.get(target))) return { error: 'The folder is a link to another place, so nothing was written.' }; }
      else if (!realAncestorIsLiteral(target)) return { error: 'The folder is (or is inside) a link to another place, so nothing was written.' }; // (the folder dialog's own path is real; a typed or planted one may not be)
      const list = files.map(f => ({ f, p: path.join(target, ...f.path.split('/')) })), same = new Set();
      for (const { f, p } of list) { // every target is checked before anything is written: a link, a wrong kind of thing or (unless chosen) an existing file stops the whole report
        const parts = f.path.split('/'); let st = null;
        if (parts.length > 1) { try { st = fs.lstatSync(path.join(target, parts[0])); } catch { /* new sub folder */ } if (st && !st.isDirectory()) return { error: `${parts[0]} is a link or not a folder, so nothing was written.` }; }
        st = null; try { st = fs.lstatSync(p); } catch { /* new file */ }
        if (st && !st.isFile()) return { error: `${f.path} is a link or not an ordinary file, so nothing was written.` };
        if (st && !(chosen && overwrite === true)) { if (!Buffer.from(f.text !== undefined ? f.text : f.b64, f.text !== undefined ? 'utf8' : 'base64').equals(fs.readFileSync(p))) return { error: `${f.path} already exists. Choose the folder with the folder button to replace its files.` }; same.add(p); } // (the very same bytes again, as when the report is opened after it was saved, is no replacement)
      }
      fs.mkdirSync(target, { recursive: true });
      const made = new Set(); // (a report may name a file twice, e.g. a shared image: the later one wins, as it did before)
      for (const { f, p } of list) { if (same.has(p)) continue; fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, f.text !== undefined ? f.text : Buffer.from(f.b64, 'base64'), { flag: (chosen && overwrite === true) || made.has(p) ? 'w' : 'wx' }); made.add(p); }
      if (open && list.some(({ f }) => f.path === open)) await openWritten(path.join(target, ...open.split('/')));
    } catch (e) { return { error: 'Cannot write the report: ' + e.message }; }
    return { count: files.length };
  },
  // A CSV / text file the user picks (the data dictionary import). Size-capped; main reads it, the page only sees the text.
  'text:open': async ({ title, kind, maxMB } = {}) => {
    const json = kind === 'json', cap = Math.min(Math.max(Number(maxMB) || 5, 1), 64) * 1024 * 1024;
    const r = await dialog.showOpenDialog(win, { title: isStr(title) ? title.slice(0, 100) : 'Open', properties: ['openFile'], filters: [json ? { name: 'JSON', extensions: ['json'] } : { name: 'CSV or text', extensions: ['csv', 'tsv', 'txt'] }, { name: 'All files', extensions: ['*'] }] });
    if (r.canceled) return null;
    try { const f = r.filePaths[0]; if (fs.statSync(f).size > cap) return { error: `The file is larger than ${cap / 1024 / 1024} MB.` }; return { text: fs.readFileSync(f, 'utf8'), name: path.basename(f) }; } catch (e) { return { error: 'Cannot read the file: ' + e.message }; }
  },
  // ---- examples: models in a folder the user chose once. The page only ever names a file from this listing, never a path.
  'examples:list': guard(async () => listExamples()),
  'examples:choose': guard(async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Choose the folder with your example models (.erm files and model.json files)', properties: ['openDirectory'] });
    if (r.canceled) return null;
    const st = readJson(dataFile('settings.json'), {}); st.examplesDir = r.filePaths[0]; writeAtomic(dataFile('settings.json'), JSON.stringify(st));
    return listExamples();
  }),
  'examples:open': guard(async ({ name } = {}) => {
    const L = listExamples(), f = L.files.find(x => x.name === name); if (!f) throw new Error('That example is not in the folder any more.');
    const p = path.join(L.dir, ...f.name.split('/'));
    if (/\.erm$/i.test(f.name)) { let M; try { M = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { throw new Error('Cannot read the example: ' + e.message); } const notes = M && typeof M === 'object' ? migratePlatforms(M) : [], err = validate(M); if (err) throw new Error(err); return { kind: 'model', model: M, name: f.name, notes }; } // opened as an untitled copy: saving never overwrites the example
    if (f.size > 64 * 1024 * 1024) throw new Error('The file is larger than 64 MB.');
    return { kind: 'modeljson', text: fs.readFileSync(p, 'utf8'), name: f.name };
  }),
  // Build Database Script (generate-db.js: "Database Creation Script File:" with a folder button, then Finish writes there and asks only about replacing an existing file).
  // The page builds the text; main writes it to an absolute .sql path. A file chosen in the save dialog is written as chosen; a typed path outside the default folder needs the person's OK in a native question the page cannot answer; an existing typed file is only replaced after a question (No by default).
  'sql:default': async ({ name } = {}) => {
    const base = isStr(name) ? name.replace(/[^\w. -]+/g, '_').replace(/^[^\w]+/, '').slice(0, 100) || 'model.sql' : 'model.sql';
    const dir = repoDir ? path.join(repoDir, 'exports', 'SQL') : usableDir(options()['dir.scripts']) || path.join(app.getPath('documents'), 'Archos DataLabs SQL');
    return { path: path.join(dir, /\.sql$/i.test(base) ? base : base + '.sql'), dir };
  },
  'sql:pick': async ({ path: p } = {}) => {
    const r = await dialog.showSaveDialog(win, { defaultPath: isStr(p) && path.isAbsolute(p) ? p : undefined, filters: [{ name: 'SQL (*.sql)', extensions: ['sql'] }] });
    if (r.canceled) return null; sqlPicked.add(r.filePath); return { path: r.filePath };
  },
  'sql:write': async ({ path: p, text } = {}) => {
    if (!isStr(p) || !path.isAbsolute(p) || !/\.sql$/i.test(p)) return { error: 'The file name must be a full path ending in .sql.' };
    if (typeof text !== 'string' || text.length > 256 * 1024 * 1024) return { error: 'bad export' };
    const target = path.resolve(p), parent = path.dirname(target), def = path.resolve((await handlers['sql:default']({ name: 'x.sql' })).dir), picked = sqlPicked.has(p);
    const inDef = parent === def && /^[\w][\w. -]{0,100}\.sql$/i.test(path.basename(target)); // a plain name in the default folder only
    if (!picked && !inDef) { // a typed path elsewhere: only the person can approve it, in a native question the page cannot answer
      const r = await dialog.showMessageBox(win, { type: 'question', buttons: ['Save', 'Cancel'], defaultId: 1, cancelId: 1, message: 'Save the script here?', detail: target });
      if (r.response !== 0) return { canceled: true };
    }
    try {
      if (inDef && linkInProject(def)) return { error: LINKED };
      if (inDef) fs.mkdirSync(def, { recursive: true });
      if (fs.realpathSync(parent) !== parent) return { error: 'The folder is a link to another place, so nothing was written.' }; // (the save dialog's own path is real; a typed or planted one may not be)
      if (picked) { let st = null; try { st = fs.lstatSync(target); } catch { /* new file */ } if (st && !st.isFile()) return { error: 'The file is a link or not an ordinary file, so it was not replaced.' }; }
      fs.writeFileSync(target, text, { flag: picked ? 'w' : 'wx' }); // a file the person did not pick in the save dialog is never replaced
    } catch (e) { return { error: e.code === 'EEXIST' ? 'The file already exists. Choose it with the folder button to replace it.' : e.message }; }
    return { path: target, dir: parent };
  },
  // Export RDF (Turtle) (rdf-ui.js): the page builds the text; main writes it to the file named in the dialog (the default folder is under the documents folder or the project's exports folder).
  // The path must be absolute and end in .ttl; an existing file is only replaced when the person picked it in the save dialog (which asks); the default folder is the only one created.
  'rdf:dir': async () => ({ dir: repoDir ? path.join(repoDir, 'exports', 'RDF') : path.join(app.getPath('documents'), 'Archos DataLabs RDF') }),
  'rdf:pick': async ({ path: p } = {}) => {
    const r = await dialog.showSaveDialog(win, { defaultPath: isStr(p) && path.isAbsolute(p) ? p : undefined, filters: [{ name: 'Turtle (*.ttl)', extensions: ['ttl'] }] });
    if (r.canceled) return null; rdfPicked.add(r.filePath); return { path: r.filePath };
  },
  'rdf:write': async ({ path: p, text } = {}) => {
    if (!isStr(p) || !path.isAbsolute(p) || !/\.ttl$/i.test(p)) return { error: 'The file name must be a full path ending in .ttl.' };
    if (typeof text !== 'string' || text.length > 64 * 1024 * 1024) return { error: 'bad export' };
    const target = path.resolve(p), def = path.resolve((await handlers['rdf:dir']()).dir), picked = rdfPicked.has(p);
    const inDef = path.dirname(target) === def && /^[\w][\w. -]{0,100}\.ttl$/i.test(path.basename(target));
    if (!picked && !inDef) { // a path typed into the box: only the person can approve it, in a native question the page cannot answer; it never replaces a file
      const r = await dialog.showMessageBox(win, { type: 'question', buttons: ['Save', 'Cancel'], defaultId: 1, cancelId: 1, message: 'Save the RDF file here?', detail: target });
      if (r.response !== 0) return { canceled: true };
    }
    try {
      if (inDef && linkInProject(def)) return { error: LINKED };
      if (inDef) fs.mkdirSync(def, { recursive: true });
      if (fs.realpathSync(path.dirname(target)) !== path.dirname(target)) return { error: 'The folder is a link to another place, so nothing was written.' }; // (as sql:write: the save dialog's own path is real; a typed or planted one may not be)
      if (picked) { let st = null; try { st = fs.lstatSync(target); } catch { /* new file */ } if (st && !st.isFile()) return { error: 'The file is a link or not an ordinary file, so it was not replaced.' }; }
      fs.writeFileSync(target, text, { flag: picked ? 'w' : 'wx' });
    } catch (e) { return { error: e.code === 'EEXIST' ? 'The file already exists.' : e.message }; }
    return { path: p };
  },
  // Diagram images: the page draws the SVG (all text escaped there) or rasterises it to a PNG; main checks what it is before it writes a file.
  'image:save': async ({ kind, data, name } = {}) => {
    const MAGIC = { png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], jpg: [0xff, 0xd8, 0xff], gif: [0x47, 0x49, 0x46, 0x38], bmp: [0x42, 0x4d] }, NAMES = { svg: 'SVG', png: 'PNG', jpg: 'JPEG', gif: 'GIF', bmp: 'Windows Bitmap' };
    if (!NAMES[kind] || typeof data !== 'string' || data.length > 90 * 1024 * 1024) return { error: 'bad image' };
    let bytes;
    if (kind === 'svg') {
      if (!/^<svg[\s>]/.test(data.trimStart()) || /<script|<foreignObject|javascript:|\son[a-z]+\s*=/i.test(data)) return { error: 'This SVG contains something that could run code, so it was not saved.' };
      bytes = Buffer.from(data, 'utf8');
    } else {
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return { error: 'bad image' };
      bytes = Buffer.from(data, 'base64');
      if (bytes.length < 8 || !bytes.subarray(0, MAGIC[kind].length).equals(Buffer.from(MAGIC[kind]))) return { error: `That is not a ${NAMES[kind]} image.` };
    }
    const r = await dialog.showSaveDialog(win, { defaultPath: exportDefault(`${typeof name === 'string' && /^[\w.-]{1,120}$/.test(name) ? name.replace(/\.[^.]*$/, '') || 'diagram' : 'diagram'}.${kind}`), filters: [{ name: NAMES[kind], extensions: kind === 'jpg' ? ['jpg', 'jpeg'] : [kind] }] });
    if (r.canceled) return null;
    try { writeExport(r.filePath, bytes); } catch (e) { return { error: 'Cannot save the image: ' + e.message }; }
    return { path: r.filePath };
  },
  // ---- macros
  'macro:run': async ({ code, model } = {}) => {
    if (typeof code !== 'string' || code.length > MACRO.code) return { error: `The automation script is longer than ${MACRO.code} characters.` };
    const bad = validate(model); if (bad) return { error: bad };
    if (macroBusy) return { error: 'An automation script is already running.' };
    macroBusy = true; macroView = {};
    try { return await runMacro(code, model); } finally { macroBusy = false; }
  },
  'macro:view': async () => { const v = macroView; macroView = {}; return v; },
  'macro:list': async () => ({ macros: savedMacros() }),
  'macro:save': async ({ id, name, code } = {}) => {
    if (!macroName(name)) return { error: 'Give the automation script a name (up to 80 characters).' };
    if (typeof code !== 'string' || code.length > MACRO.code) return { error: `The automation script is longer than ${MACRO.code} characters.` };
    const l = savedMacros(), i = typeof id === 'string' ? l.findIndex(m => m.id === id) : -1;
    if (i < 0 && l.length >= MACRO.saved) return { error: `At most ${MACRO.saved} saved automation scripts.` };
    const m = { id: i >= 0 ? id : crypto.randomUUID(), name: name.trim(), code };
    if (i >= 0) l[i] = m; else l.push(m);
    return { id: m.id, macros: keepMacros(l) };
  },
  'macro:delete': async ({ id } = {}) => ({ macros: keepMacros(savedMacros().filter(m => m.id !== id)) }),
  // Open a macro from a file: the page gets the text only (the path never leaves this process).
  'macro:open': async () => {
    const r = await dialog.showOpenDialog(win, { filters: [{ name: 'Automation Script', extensions: ['js', 'txt'] }], properties: ['openFile'] });
    if (r.canceled) return null;
    try {
      const f = r.filePaths[0];
      if (fs.statSync(f).size > MACRO.code) return { error: `That file is longer than ${MACRO.code} characters.` };
      return { name: path.basename(f).replace(/\.[^.]*$/, '').slice(0, 80) || 'Automation Script', code: fs.readFileSync(f, 'utf8') };
    } catch (e) { return { error: 'Cannot read the file: ' + e.message }; }
  },
  // ---- version control. The repository folder only ever comes from a folder dialog and lives here, never in the page.
  'repo:info': guard(async () => ({ dir: repoDir, branch: repoDir ? await gitm.branchName(repoDir) : null, identity: identity() })),
  'repo:identity': guard(async a => { const v = gitm.authorOf(a); const s = readJson(dataFile('settings.json'), {}); s.author = v; writeAtomic(dataFile('settings.json'), JSON.stringify(s)); return { ok: true }; }),
  'repo:chooseInit': guard(async ({ model } = {}) => {
    const bad = validate(model); if (bad) throw new Error(bad);
    const r = await dialog.showOpenDialog(win, { title: 'Choose an empty folder for the repository', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled) return null;
    const dir = gitm.checkDir(r.filePaths[0]);
    if (fs.existsSync(path.join(dir, 'model.json'))) throw new Error('This folder already contains a model. Use "Open a repository" instead.');
    await gitm.init(dir); setRepo(dir);
    return { dir, ...(await repoStatus(model)) };
  }),
  'repo:chooseOpen': guard(async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Open a repository', properties: ['openDirectory'] });
    return r.canceled ? null : openRepoDir(r.filePaths[0]);
  }),
  // ---- projects: a project is a folder (a git repository in the format of repo.js) holding the whole model: conceptual, logical and physical levels,
  // sub models, data dictionary, glossary, lineage, metric views, and the version history. Generated files go to its exports/ folder.
  'project:new': guard(async ({ model } = {}) => {
    const bad = validate(model); if (bad) throw new Error(bad);
    const r = await dialog.showOpenDialog(win, { title: 'Choose an empty folder for the new project', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled) return null;
    const dir = gitm.checkDir(r.filePaths[0]);
    if (fs.readdirSync(dir).some(n => !n.startsWith('.'))) throw new Error('That folder is not empty. Choose an empty folder (or make a new one) for the project.');
    await gitm.init(dir); await gitm.commit(dir, REPO.toFiles(model), 'Create project', identity() || { name: 'Archos DataLabs', email: 'archos-datalabs@localhost' });
    setRepo(dir); recordProject(dir); ensureProjectFile(dir);
    return { dir, ...(await repoStatus(model)) };
  }),
  'project:open': guard(async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Open a project', filters: [{ name: 'Archos DataLabs project', extensions: ['adlproj'] }, { name: 'Older project (model.json)', extensions: ['json'] }], properties: ['openFile'] });
    return r.canceled ? null : openRepoDir(dirOfProjectFile(r.filePaths[0]));
  }),
  'project:startup': guard(async () => { const f = startupProject; startupProject = null; return f ? openRepoDir(dirOfProjectFile(f)) : null; }), // a project file the OS opened this app with (double-click)
  'project:recent': guard(async () => ({ projects: recentProjects() })),
  'project:openRecent': guard(async ({ dir } = {}) => { if (!isStr(dir) || !recentProjects().some(p => p.dir === dir)) throw new Error('That project is not in the recent list.'); return openRepoDir(dir); }),
  'project:reveal': guard(async () => { if (repoDir) shell.showItemInFolder(repoDir); return { ok: true }; }),
  'project:summary': guard(async () => { const dir = needRepo(); const x = await gitm.log(dir, 1); const ex = path.join(dir, 'exports'); let n = 0; try { n = fs.readdirSync(ex).length; } catch { /* no exports yet */ } return { dir, file: projectFileIn(dir), last: x[0] || null, exports: n }; }),
  'repo:status': guard(async ({ model } = {}) => repoStatus(model)),
  'repo:commit': guard(async ({ model, message, author } = {}) => {
    const bad = validate(model); if (bad) throw new Error(bad);
    const a = gitm.authorOf(author), r = await gitm.commit(needRepo(), REPO.toFiles(model), typeof message === 'string' ? message : '', a);
    const s = readJson(dataFile('settings.json'), {}); s.author = a; writeAtomic(dataFile('settings.json'), JSON.stringify(s));
    return { ...r, ...(await repoStatus(model)) };
  }),
  'repo:log': guard(async () => ({ versions: await gitm.log(needRepo(), 300) })),
  'repo:tag': guard(async ({ name, hash, message } = {}) => { await gitm.tag(needRepo(), name, hash, message); return { versions: await gitm.log(repoDir, 300) }; }),
  'repo:untag': guard(async ({ name } = {}) => { await gitm.untag(needRepo(), name); return { versions: await gitm.log(repoDir, 300) }; }),
  'repo:readAt': guard(async ({ hash } = {}) => REPO.fromFiles(await gitm.readAt(needRepo(), gitm.hashOf(hash)))),
  // ---- teamwork (6c)
  'repo:remotes': guard(async () => ({ remotes: await gitm.remotes(needRepo()) })),
  'repo:addRemote': guard(async ({ name, url } = {}) => { const dir = needRepo(); await trustLocalRemote(dir, gitm.remoteUrl(url)); return { remotes: await gitm.addRemote(dir, name, url) }; }),
  'repo:removeRemote': guard(async ({ name } = {}) => ({ remotes: await gitm.removeRemote(needRepo(), name) })),
  'repo:sync': guard(async ({ remote } = {}) => { const dir = needRepo(); await trustLocalRemote(dir, remote, true); return { sync: await gitm.fetchRemote(dir, remote), remotes: await gitm.remotes(dir) }; }),
  'repo:push': guard(async ({ remote } = {}) => { const dir = needRepo(); await trustLocalRemote(dir, remote, true); return { sync: await gitm.push(dir, remote) }; }),
  'repo:pull': guard(async ({ remote, model, author } = {}) => {
    const dir = needRepo(), bad = validate(model); if (bad) throw new Error(bad);
    await trustLocalRemote(dir, remote, true);
    await gitm.status(dir, REPO.toFiles(model)); // bring the working files up to date with the editor, so unsaved work counts as "uncommitted"
    const r = await gitm.pull(dir, remote, whoOr(author), accept);
    const sync = await syncOf(dir, remote); // ahead/behind is recomputed after every pull, never left showing the previous numbers
    if (r.status === 'conflicts') return { status: r.status, sync, conflicts: await summarizeConflicts(dir) };
    if (r.status === 'up-to-date') return { status: r.status, sync, note: r.note };
    return { status: r.status, sync, head: r.head, ...REPO.fromFiles(gitm.readWorktree(dir)) }; // the editor reloads what is now on disk
  }),
  'repo:conflicts': guard(async () => ({ conflicts: await summarizeConflicts(needRepo()) })),
  'repo:resolve': guard(async ({ choices, author } = {}) => {
    const dir = needRepo(), c = {};
    if (choices && typeof choices === 'object') for (const [k, v] of Object.entries(choices)) if (typeof k === 'string' && (v === 'ours' || v === 'theirs')) c[k] = v;
    await gitm.resolve(dir, c, whoOr(author), accept);
    return { ...REPO.fromFiles(gitm.readWorktree(dir)), sync: await syncOf(dir) };
  }),
  'repo:abortMerge': guard(async () => { const dir = needRepo(); await gitm.abortMerge(dir); return { ...REPO.fromFiles(gitm.readWorktree(dir)), sync: await syncOf(dir) }; }),
  // ---- branches: switching and merging never touch uncommitted work (git.js refuses), and the target is checked as a model first
  'repo:branches': guard(async () => ({ branches: await gitm.branches(needRepo()) })),
  'repo:newBranch': guard(async ({ name, model } = {}) => { // work not yet committed comes along to the new branch
    const dir = needRepo(); await repoStatus(model); await gitm.createBranch(dir, name);
    return { branches: await gitm.branches(dir), ...(await repoStatus(model)) };
  }),
  'repo:switchBranch': guard(async ({ name, model } = {}) => {
    const dir = needRepo(); await repoStatus(model); // the editor's current state becomes the worktree, so unsaved work counts as uncommitted
    const r = await gitm.switchBranch(dir, name, accept);
    return { ...r, branches: await gitm.branches(dir), ...REPO.fromFiles(gitm.readWorktree(dir)) }; // the editor loads what is on disk now
  }),
  'repo:mergeBranch': guard(async ({ name, model, author } = {}) => {
    const dir = needRepo(); await repoStatus(model);
    const r = await gitm.mergeBranch(dir, name, whoOr(author), accept), branches = await gitm.branches(dir);
    if (r.status === 'conflicts') return { status: r.status, branches, conflicts: await summarizeConflicts(dir) };
    if (r.status === 'up-to-date') return { status: r.status, branches };
    return { status: r.status, head: r.head, branches, ...REPO.fromFiles(gitm.readWorktree(dir)) };
  }),
  'repo:deleteBranch': guard(async ({ name } = {}) => { const dir = needRepo(); await gitm.deleteBranch(dir, name); return { branches: await gitm.branches(dir) }; }),
  'repo:locks': guard(async () => ({ locks: gitm.readLocks(needRepo()) })),
  'repo:lock': guard(async ({ id, release, force, author } = {}) => {
    const dir = needRepo(), locks = await gitm.lock(dir, id, whoOr(author), release === true, force === true);
    let shared = null; const rs = await gitm.remotes(dir); // share it straight away so others see it; failing to is not fatal
    if (rs.length) { try { await trustLocalRemote(dir, rs[0].name, true); await gitm.push(dir, rs[0].name); shared = true; } catch (e) { shared = e.message; } }
    return { locks, shared };
  }),
  'repo:chooseClone': guard(async ({ url } = {}) => {
    await trustLocalRemote(null, gitm.remoteUrl(url));
    const r = await dialog.showOpenDialog(win, { title: 'Choose an empty folder to clone into', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled) return null;
    const dir = await gitm.clone(url, r.filePaths[0]);
    const { model, warnings } = REPO.fromFiles(gitm.readWorktree(dir));
    setRepo(dir);
    return { dir, model, warnings, ...(await repoStatus(model)) };
  }),
  'repo:close': async () => { repoDir = null; return { ok: true }; },
  'recent:list': async () => recents(),
  // one recovery file per document with unsaved work: recovery-<docId>.json
  'recovery:save': async data => { if (data && isDocId(data.id) && validate(data.model) === null) writeAtomic(recoveryFile(data.id), JSON.stringify({ id: data.id, path: typeof data.path === 'string' ? data.path : null, model: data.model })); },
  'recovery:load': async () => {
    const old = dataFile('recovery.json'); // the one file of earlier versions is one document now
    if (fs.existsSync(old)) { const id = crypto.randomUUID(); try { fs.renameSync(old, recoveryFile(id)); } catch { /* left where it is: tried again next start */ } }
    const out = [];
    for (const f of fs.readdirSync(app.getPath('userData')).filter(n => /^recovery-[\w-]{1,64}\.json$/.test(n)).sort()) {
      const d = readJson(path.join(app.getPath('userData'), f), null), id = f.slice(9, -5);
      const notes = d && d.model && typeof d.model === 'object' ? migratePlatforms(d.model) : []; // (as before: moved first, then validated)
      if (d && d.model && typeof d.model === 'object' && validate(d.model) === null) out.push({ id, path: typeof d.path === 'string' ? d.path : null, model: d.model, notes });
    }
    return out;
  },
  'recovery:clear': async arg => { // {id}: that document's file; {all: true}: every document's
    const ids = arg && arg.all === true ? fs.readdirSync(app.getPath('userData')).map(n => /^recovery-([\w-]{1,64})\.json$/.exec(n)).filter(Boolean).map(m => m[1]) : arg && isDocId(arg.id) ? [arg.id] : [];
    for (const id of ids) try { fs.unlinkSync(recoveryFile(id)); } catch { /* none */ }
  },
  'dialog:confirm': async ({ message, yes, no, defaultNo }) => {
    if (![message, yes, no].every(isStr)) return false;
    const r = await dialog.showMessageBox(win, { type: 'question', buttons: [yes, no], defaultId: defaultNo === true ? 1 : 0, cancelId: 1, message });
    return r.response === 0;
  },
  'dialog:info': async ({ message, error, warning } = {}) => { if (isStr(message)) await dialog.showMessageBox(win, { type: error === true ? 'error' : warning === true ? 'warning' : 'info', buttons: ['OK'], message }); }, // a message with OK (the RDF export's result)
  'app:dirty': async v => { if (v && isDocId(v.id)) openDocs.set(v.id, { dirty: v.dirty === true, path: isStr(v.path) ? v.path : null, dir: isStr(v.dir) ? v.dir : null }); }, // the window asks before closing while ANY document is dirty
  'app:closeNow': async () => { openDocs.clear(); win.close(); endClose(); },
  'app:user': async () => { try { const os = require('os'); return `${process.env.USERDOMAIN || os.hostname().split('.')[0].toUpperCase()}\\${os.userInfo().username}`; } catch { return ''; } }, // the name that stamps a comment: <DOMAIN>\<user> (no domain here, so the machine's name)
  'app:quit': async () => { win.close(); }, // Home > Exit: the window's own close, which asks about unsaved documents (a page's window.close() skips the close event)
  'app:closeAbort': async () => endClose(), // the page asked about the unsaved documents and the user cancelled (or a save failed)
  'app:docClosed': async v => { if (v && isDocId(v.id)) { openDocs.delete(v.id); closeAiDoc(v.id); } },
  'dialog:ask3': async ({ message }) => { // Save changes to <name>? 0 = Yes, 1 = No, 2 = Cancel
    if (!isStr(message)) return 2;
    const r = await dialog.showMessageBox(win, { type: 'question', buttons: ['Yes', 'No', 'Cancel'], defaultId: 0, cancelId: 2, message });
    return r.response;
  },
  'repo:activate': async dir => { repoDir = dir === null ? null : knownRepos.has(dir) ? dir : repoDir; }, // the active document's repository (only one the page was given by a dialog)
  // ---- import / reverse engineering. The renderer never supplies a file path: files come from a dialog, passwords from the keyring.
  'db:reverseSqlite': async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'SQLite database', extensions: ['db', 'sqlite', 'sqlite3', 'db3'] }, { name: 'All files', extensions: ['*'] }] });
    if (r.canceled) return null;
    try {
      const f = r.filePaths[0];
      if (fs.statSync(f).size > 512 * 1024 * 1024) return { error: 'SQLite file is larger than 512 MB.' };
      return { ...finishImport(await dbm.introspectSqlite(new Uint8Array(fs.readFileSync(f))), 'sqlite'), source: f };
    } catch (e) { return { error: e.message }; }
  },
  'db:schemas': async raw => { // -> {schemas, warnings} (the plain-connection notice): the schemas of a PostgreSQL, SQL Server or Oracle database, for the multi-select on the first page of the Reverse Engineer wizard (and the Compare wizard's live target)
    let cfg;
    try { cfg = dbm.parseConn(raw); } catch (e) { return { error: e.message }; }
    const lister = Object.hasOwn(LIVE_SCHEMAS, cfg.kind) ? LIVE_SCHEMAS[cfg.kind] : null; // (as db:reverse: no lister, no saved-password lookup)
    if (!lister) return { error: `Several schemas are not available for ${cfg.kind} in this build.` };
    cfg.password = cfg.password || await getSecret(dbm.connKey(cfg)) || undefined;
    try { return await lister(cfg); } catch (e) { return { error: dbm.scrub(e, cfg.password) }; }
  },
  'db:reverse': async raw => {
    let cfg;
    try { cfg = dbm.parseConn(raw); } catch (e) { return { error: e.message }; }
    const reader = Object.hasOwn(LIVE_READERS, cfg.kind) ? LIVE_READERS[cfg.kind] : null; // a kind without a reader never reaches another protocol, and never has its saved password fetched
    if (!reader) return { error: `Live reverse engineering is not available for ${cfg.kind} in this build.` };
    cfg.password = cfg.password || await getSecret(dbm.connKey(cfg)) || undefined; // blank password => the saved one, if any
    try {
      const out = finishImport(await reader(cfg), cfg.kind);
      if (cfg.remember && cfg.password) { const s = await setSecret(dbm.connKey(cfg), cfg.password); if (s.error) out.warnings.unshift(s.error); }
      return out;
    } catch (e) { return { error: dbm.scrub(e, cfg.password) }; }
  },
  'ddl:import': async ({ dialect } = {}) => {
    if (!require('./ddl.js').DIALECTS.includes(dialect)) return { error: 'Unknown SQL dialect.' };
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'SQL', extensions: ['sql', 'ddl', 'txt'] }, { name: 'All files', extensions: ['*'] }] });
    if (r.canceled) return null;
    try {
      const f = r.filePaths[0];
      if (fs.statSync(f).size > 50 * 1024 * 1024) return { error: 'SQL file is larger than 50 MB.' };
      const job = { file: f, dialect, budgetMs: DDL_BUDGET_MS, coRe: options()['co.re'] };
      // Give the parser's own deadline a head start; this watchdog also covers unresponsive workers.
      return await offThread('ddlworker.js', job, { ms: DDL_BUDGET_MS + 5000, mb: 3072 });
    } catch (e) {
      switch (e.code) {
        case 'ERR_OFFTHREAD_TIMEOUT': return { error: `The SQL file is too large or too complex to read within ${Math.round(DDL_BUDGET_MS / 1000)} seconds.` };
        case 'ERR_WORKER_OUT_OF_MEMORY': return { error: 'The SQL file is too large to read: the importer ran out of memory.' };
        case 'ERR_OFFTHREAD_EXIT': return { error: 'The SQL importer stopped before it finished.' };
        case 'ERR_OFFTHREAD_REPLY': return { error: 'The SQL file could not be read.' };
        default: return { error: e.message };
      }
    }
  },
};

// ER_DDL_BUDGET_MS is for tests.
const DDL_BUDGET_MS = Number(process.env.ER_DDL_BUDGET_MS) || 60000;

async function htmlToPdf(html) {
  const tmp = path.join(app.getPath('userData'), `report-${process.pid}-${Date.now()}.html`);
  fs.writeFileSync(tmp, html);
  const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false, contextIsolation: true, nodeIntegration: false } });
  try {
    w.webContents.on('will-navigate', e => e.preventDefault());
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    await w.loadFile(tmp);
    return await w.webContents.printToPDF({ printBackground: true, pageSize: 'A4', margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 } });
  } finally { w.destroy(); try { fs.unlinkSync(tmp); } catch {} }
}

// ---- version control helpers ----
const syncOf = async (dir, remote) => { try { const rs = await gitm.remotes(dir); const n = remote || (rs[0] && rs[0].name); return n ? await gitm.syncState(dir, n) : null; } catch { return null; } };
const accept = files => REPO.fromFiles(files); // a candidate set of files must load as a valid model, or the operation is refused
// The identity used for merge and lock commits: what the user typed in the dialog (validated, then remembered), else what was saved before.
function whoOr(author) {
  if (author && typeof author === 'object' && (author.name || author.email)) { const a = gitm.authorOf(author); const s = readJson(dataFile('settings.json'), {}); s.author = a; writeAtomic(dataFile('settings.json'), JSON.stringify(s)); return a; }
  return who();
}
const who = () => { const a = identity(); if (!a) throw new Error('Enter your name and email on the Changes tab first: they are recorded in merge and lock commits.'); return a; };
function summarizeConflicts(dir) { return gitm.conflicts(dir).then(list => list.map(c => {
  const parse = t => { try { return t === null ? null : JSON.parse(t); } catch { return undefined; } };
  const o = parse(c.ours), t = parse(c.theirs), show = v => { const s = JSON.stringify(v); return s === undefined ? 'unset' : s.length > 40 ? s.slice(0, 39) + '…' : s; };
  const side = x => (x === null ? { deleted: true, summary: 'deleted' } : x === undefined ? { deleted: false, summary: 'unreadable' } : { deleted: false, summary: Array.isArray(x.a) ? `${x.n} (${x.a.length} columns)` : String(x.n || x.term || x.id || 'changed') });
  const diff = [];
  if (o && t) {
    for (const k of new Set([...Object.keys(o), ...Object.keys(t)])) if (!['a', 'idx'].includes(k) && JSON.stringify(o[k]) !== JSON.stringify(t[k])) diff.push(`${k}: ${show(o[k])} (mine) vs ${show(t[k])} (theirs)`);
    if (Array.isArray(o.a) && Array.isArray(t.a)) {
      const oa = new Map(o.a.map(a => [a.id, a])), ta = new Map(t.a.map(a => [a.id, a]));
      for (const id of new Set([...oa.keys(), ...ta.keys()])) {
        const x = oa.get(id), y = ta.get(id);
        if (!x || !y) { diff.push(`column ${(x || y).n}: only ${x ? 'mine' : 'theirs'} has it`); continue; }
        for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (JSON.stringify(x[k]) !== JSON.stringify(y[k])) diff.push(`column ${x.n}.${k}: ${show(x[k])} (mine) vs ${show(y[k])} (theirs)`);
      }
    }
  }
  return { path: c.path, managed: c.managed, kind: REPO.describe(c.path).kind, ours: side(o), theirs: side(t), diff: diff.slice(0, 14) };
})); }
let repoDir = null; // the repository the ACTIVE document lives in (set only from a folder dialog; the page moves it with repo:activate)
const knownRepos = new Set(); // every folder the dialogs gave this session
const setRepo = dir => { repoDir = dir; knownRepos.add(dir); };
// ---- projects (see 'project:new' above)
// Options > Directories: Database Scripts is where Export SQL starts (outside a project).
const recoveryFile = id => dataFile(`recovery-${id}.json`);
const QL_FILES = { ddo: 'DDO Files', gpo: 'GPO Files', cmo: 'CMO Files', nso: 'NSO Files', xqo: 'XQO Files', rvo: 'RVO Files' }; // (quicklaunch.js WIZ)
const exportDefault = name => { const base = path.basename(String(name)); if (!repoDir) { const d = /\.sql$/i.test(base) ? usableDir(options()['dir.scripts']) : null; return d ? path.join(d, base) : base; } const d = path.join(repoDir, 'exports'); try { fs.mkdirSync(d, { recursive: true }); } catch { return base; } return path.join(d, base); };
function recordProject(dir) { const st = readJson(dataFile('settings.json'), {}); st.projects = [dir, ...(Array.isArray(st.projects) ? st.projects : []).filter(x => x !== dir)].slice(0, 12); writeAtomic(dataFile('settings.json'), JSON.stringify(st)); }
function recentProjects() {
  const st = readJson(dataFile('settings.json'), {});
  return (Array.isArray(st.projects) ? st.projects : []).filter(d => isStr(d) && fs.existsSync(path.join(d, '.git')) && fs.existsSync(path.join(d, 'model.json'))).map(d => { let name = path.basename(d); try { name = JSON.parse(fs.readFileSync(path.join(d, 'model.json'), 'utf8')).name || name; } catch { /* the folder name */ } return { dir: d, name }; });
}
// The project file: a tiny pointer that lives in the project folder and is what you open. Everything else stays in the folder.
const PROJECT_EXT = '.adlproj';
let startupProject = process.argv.slice(1).find(a => typeof a === 'string' && a.endsWith(PROJECT_EXT) && fs.existsSync(a)) || null;
const projectFileIn = dir => { try { const f = fs.readdirSync(dir).find(n => n.endsWith(PROJECT_EXT)); return f ? path.join(dir, f) : null; } catch { return null; } };
function ensureProjectFile(dir) { // folders made before project files existed, and clones, get one when opened; a read-only folder just goes without
  if (projectFileIn(dir)) return;
  try { fs.writeFileSync(path.join(dir, path.basename(dir) + PROJECT_EXT), JSON.stringify({ kind: 'project', format: 1, app: 'Archos DataLabs', note: 'Open this file with Archos DataLabs. The model and its history are in this folder.' }, null, 2) + '\n', { flag: 'wx' }); } catch { /* read-only or exists */ }
}
function dirOfProjectFile(p) { // the file picked in a dialog (or given by the OS) -> its project folder
  if (!isStr(p)) throw new Error('No project file.');
  const b = path.basename(p), st = fs.statSync(p);
  if (!st.isFile() || !(b === 'model.json' || b.endsWith(PROJECT_EXT))) throw new Error('That is not a project file. Choose a file ending in .adlproj (or a project folder\'s model.json).');
  if (b !== 'model.json') { let j; if (st.size > 10000) throw new Error('That project file is too large to be one.'); try { j = JSON.parse(fs.readFileSync(p, 'utf8')); } catch { /* reported below */ } if (!j || j.kind !== 'project') throw new Error('That file is not an Archos DataLabs project file.'); }
  return path.dirname(p);
}
async function openRepoDir(dir) {
  dir = gitm.checkDir(dir);
  if (!gitm.isRepo(dir)) throw new Error('This folder is not a project (it is not a git repository: it has no .git folder). Use New Project to make one.');
  await gitm.status(dir, null); // refuses repositories whose configuration can run programs
  const { model, warnings } = REPO.fromFiles(gitm.readWorktree(dir)), already = docHolding({ dir });
  setRepo(dir); recordProject(dir); ensureProjectFile(dir);
  return { dir, model, warnings, ...(already ? { already } : {}), ...(await repoStatus(model)) }; // already: a document holds this folder (the page shows that one, or reloads it when it is the active one)
}
const identity = () => { const a = readJson(dataFile('settings.json'), {}).author; try { return a ? gitm.authorOf(a) : null; } catch { return null; } };
const needRepo = () => { if (!repoDir) throw new Error('No repository is open.'); return repoDir; };
// A remote that is a folder on this computer (or a file:// address) is used by running git inside THAT repository. git.js switches its hooks and settings off; the person still has to say that this folder is meant (a native question the page
// cannot answer), once per repository and address, whether it is being added, cloned or already set as a remote (a repository somebody else made can name one).
const localRemotesOk = new Set();
async function trustLocalRemote(dir, remoteOrUrl, isName) {
  let url = remoteOrUrl; if (isName) { const r = (await gitm.remotes(dir)).find(x => x.name === remoteOrUrl); url = r ? r.url : ''; }
  if (!url || !gitm.isLocalRemote(url) || localRemotesOk.has(`${dir}\0${url}`)) return;
  const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Use this folder', 'Cancel'], defaultId: 1, cancelId: 1, message: 'Share through a folder on this computer?', detail: `${url}\n\nThe repository in that folder will be read and written by git. Its own hooks and settings are switched off, but continue only if you trust the folder.` });
  if (r.response !== 0) throw new Error('A folder is only used as a remote after you approve it.');
  localRemotesOk.add(`${dir}\0${url}`);
}
/** @param {(arg?: any) => Promise<any>} fn */
function guard(fn) { return async arg => { try { return await fn(arg); } catch (e) { return { error: e.message }; } }; } // a declaration: the handler table below calls it while it is being built. Expected failures reach the page as {error}
async function repoStatus(model) {
  const bad = validate(model); if (bad) throw new Error(bad);
  const s = await gitm.status(needRepo(), REPO.toFiles(model));
  return { dir: s.dir, branch: s.branch, head: s.head, merging: s.merging, changes: s.changes };
}

// Secrets: refuse to store when the OS has no keyring (Linux without libsecret) rather than store weakly. Main-process only.
async function setSecret(key, value) { // (the async safeStorage methods: the sync ones are deprecated and Electron 46 removes them; the stored bytes are the same)
  if (!(await safeStorage.isAsyncEncryptionAvailable()) || safeStorage.getSelectedStorageBackend?.() === 'basic_text') return { error: 'Password not saved: no OS keyring available.' };
  try { await secretFile().put(key, async () => (await safeStorage.encryptStringAsync(value)).toString('base64')); } catch (e) { return { error: 'Password not saved: ' + e.message }; }
  return { ok: true };
}
let secrets = null;
const secretFile = () => secrets || (secrets = dbm.createSecretFile(dataFile('secrets.json'))); // (one queue for the file: serialized, mode 0600; db.js)
// The live databases by connection kind: the readers (db:reverse) and, for the kinds that have several schemas, the schema lists (db:schemas). Db2 has neither (it needs a native client).
const LIVE_READERS = { postgres: cfg => dbm.introspectPostgres(cfg, { viewDeps: true }), mysql: cfg => dbm.introspectMysql(cfg), sqlserver: cfg => dbm.introspectSqlserver(cfg), oracle: cfg => dbm.introspectOracle(cfg), db2: cfg => dbm.introspectDb2(cfg) };
const LIVE_SCHEMAS = { postgres: cfg => dbm.listSchemasPostgres(cfg), sqlserver: cfg => dbm.listSchemasSqlserver(cfg), oracle: cfg => dbm.listSchemasOracle(cfg), db2: cfg => dbm.listSchemasDb2(cfg) };
async function getSecret(key) {
  const v = secretFile().get(key);
  try { return v && (await safeStorage.isAsyncEncryptionAvailable()) ? (await safeStorage.decryptStringAsync(Buffer.from(v, 'base64'))).result : null; } catch { return null; }
}
// `schema` is returned too: comparison needs the exact facts of the source (constraint names, exact types), not the lossy model.
const finishImport = ({ schema, warnings }, dialect) => { const r = schemaToModel(schema, dialect, options()['co.re']); return { model: r.model, schema, warnings: [...warnings, ...r.warnings], read: warnings }; }; // read: what the source itself reported (the Reverse Engineer wizard builds the model again from a chosen part of `schema`)

// Only the main window's own top frame (never another window that carries the preload, nor a frame inside it) may call a handler. The window cannot navigate (see createWindow), so that frame is index.html.
const fromAppPage = ev => !!win && !win.isDestroyed() && ev.sender === win.webContents && ev.senderFrame === win.webContents.mainFrame;

function createWindow() {
  const wa = screen.getPrimaryDisplay().workAreaSize; // a small or scaled screen (1280x720 at 150%) gets a window that fits it, never one larger than its work area
  win = new BrowserWindow({
    width: Math.min(1280, wa.width), height: Math.min(800, wa.height), minWidth: Math.min(1024, wa.width), minHeight: Math.min(700, wa.height), icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  if (options()['app.maximize']) win.maximize(); // Options > Application: Maximize Application Window
  // The window shows index.html and nothing else: no navigation (a link, location.href, a redirect), no new windows, no <webview>, no permission of any kind. (The page carries the preload and the IPC gate only answers index.html, but a page that
  // could be sent elsewhere would still be a page that could be sent to attacker-chosen local content.)
  const wc = win.webContents;
  wc.on('will-navigate', e => e.preventDefault()); wc.on('will-redirect', e => e.preventDefault()); wc.on('will-attach-webview', e => e.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.session.setPermissionRequestHandler((_w, _p, cb) => cb(false)); wc.session.setPermissionCheckHandler(() => false);
  win.loadFile('index.html');
  win.on('close', e => { // the page asks about each document with unsaved work, in tab order (app.js closeDocs); it ends with closeNow, or closeAbort when the user cancelled
    if (!anyDirty()) return;
    e.preventDefault();
    if (closing) return;
    closing = true;
    win.webContents.send('app:closeRequest');
    armClose();
  });
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  // AI Assistant: installed Linux and Windows apps carry it, off until the user turns it on (ai.on); a source run needs ARCHOS_AI_PREVIEW=1.
  // The MCP server is for the source preview only: a packaged build ignores the variable.
  const preview = !app.isPackaged && process.env.ARCHOS_AI_PREVIEW === '1';
  if (preview || (app.isPackaged && (process.platform === 'linux' || process.platform === 'win32'))) {
    const ai = require('./ai-main.js').createAiHandlers({
      app, mcp: preview, openDocs, dialog, safeStorage, window: () => win, userData: app.getPath('userData'), read: options,
      write: next => writeAtomic(dataFile('options.json'), JSON.stringify(next)), getSecret, setSecret,
      revokeSecret: async key => { await secretFile().remove(key); return { ok: true }; },
    });
    Object.assign(handlers, ai.handlers); closeAiDoc = ai.closeDoc;
  }
  for (const [ch, fn] of Object.entries(handlers)) ipcMain.handle(ch, async (ev, arg) => {
    if (!fromAppPage(ev)) throw new Error('untrusted sender');
    inflight++; clearTimeout(closeTimer); closeTimer = null; // a sign of life: the close timer waits for the request to be served
    try { return await fn(arg); } finally { inflight--; armClose(); }
  });
  createWindow();
});
app.on('window-all-closed', () => app.quit());
