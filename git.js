// Git access for the main process. A model is a folder (see repo.js) in a git repository.
//
// Safety model. Opening a repository somebody else made is the classic way to run their code (fsmonitor, merge drivers, clean/smudge
// filters, hooks, credential helpers, remote helpers ...). So:
//   * git is run with an argument array, never a shell, in a scrubbed environment (no GIT_DIR/GIT_CONFIG*/...), with hooks pointed at an
//     empty folder, fsmonitor off, no pager, no prompts, and a timeout;
//   * a repository whose own config could run a program (or redirect urls / the worktree) is REFUSED, checked before every command;
//   * the repository root must be the chosen folder itself (a `.git` DIRECTORY inside it), never a parent or a gitfile redirect;
//   * every name, hash and address that reaches git is validated first; nothing the page sends is used as a path;
//   * worktree files are only written/deleted inside the folders this format owns, and never through a symlink;
//   * only the files this format owns are ever staged.
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = require('./repo.js');

// ---------------- validation ----------------
const refName = (s, what) => {
  if (typeof s !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/.test(s) || /\.\.|\/\/|\/$|\.$|@\{/.test(s) || s.split('/').some(p => p.startsWith('.') || p.endsWith('.lock')))
    throw new Error(`Invalid ${what}: use letters, digits, and . _ - / (not starting with a dot or dash).`);
  return s;
};
const hashOf = s => { if (typeof s !== 'string' || !/^[0-9a-f]{7,40}$/.test(s)) throw new Error('Invalid version id.'); return s; };
const oneLine = (s, what, max) => { if (typeof s !== 'string' || !s.trim() || s.length > max || /[\u0000-\u001f\u007f]/.test(s)) throw new Error(`Invalid ${what}.`); return s.trim(); };
function remoteUrl(s) {
  const bad = r => { throw new Error('Remote address rejected: ' + r); };
  if (typeof s !== 'string' || s.length < 3 || s.length > 500 || /[\s\u0000-\u001f\u007f]/.test(s) || s.startsWith('-')) bad('not a valid address');
  if (/^[A-Za-z][A-Za-z0-9+.-]*::/.test(s)) bad('remote helpers (ext::, fd::, ...) are not allowed');
  if (/:\/\/[^/@]*:[^/@]*@/.test(s)) bad('do not put a password in the address; use SSH keys or a credential helper');
  if (/:\/\/[^/@]*:(?!\d*(\/|$))[^@]*@/.test(s)) bad('do not put a password in the address; use SSH keys or a credential helper'); // a password holding a /
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):\/\//.exec(s);
  if (m) { if (!['https', 'http', 'ssh', 'file'].includes(m[1].toLowerCase())) bad(`the ${m[1]}:// scheme is not allowed`); return s; }
  if (/^[\w.-]+@[\w.-]+:[^\s]+$/.test(s)) return s; // user@host:path
  if (path.isAbsolute(s)) return s;                 // a folder on this machine
  return bad('use https://, ssh://, user@host:path, or an absolute folder path');
}
// A remote that is a folder (or file://) is read and written by running git INSIDE that other repository, with ITS hooks and configuration: it is only used after the person says so, and with those neutralised (see localTransport).
const isLocalRemote = u => {
  u = String(u);
  if (/^file:\/\//i.test(u)) return true;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(u)) return false; // https://, ssh://, ...
  if (/^[A-Za-z]:[\\/]/.test(u)) return true; // C:\folder
  return !/^[^/\\]+:/.test(u); // host:path and user@host:path are ssh (a colon before any slash); the rest is a path
};
const authorOf = a => {
  if (!a || typeof a !== 'object') throw new Error('Author name and email are required.');
  const name = oneLine(a.name, 'author name', 100), email = oneLine(a.email, 'author email', 200);
  if (/[<>]/.test(name) || !/^[^\s@<>]+@[^\s@<>]+$/.test(email)) throw new Error('Invalid author name or email.');
  return { name, email };
};

// ---------------- repository trust ----------------
// Config keys that make git execute something, or silently redirect it. A repository that sets any of them is refused.
const DANGEROUS = [
  [/^core\.(fsmonitor|sshcommand|hookspath|pager|editor|askpass|gitproxy|attributesfile|worktree|alternaterefscommand)$/, 'core setting'],
  [/^(include|includeif\..*)\.path$/, 'config include'], [/^filter\..*\.(clean|smudge|process)$/, 'content filter'], [/^diff\.(external)$/, 'external diff'],
  [/^diff\..*\.(textconv|command)$/, 'diff driver'], [/^merge\..*\.driver$/, 'merge driver'], [/^credential(\..*)?\.helper$/, 'credential helper'],
  [/^url\..*\.(insteadof|pushinsteadof)$/, 'url rewrite'], [/^remote\..*\.(receivepack|uploadpack|proxy|vcs|pushurl)$/, 'remote command'],
  [/^(gpg\.program|gpg\..*\.program|uploadpack\.packobjectshook|sequence\.editor|http\.proxy|ssh\.variant)$/, 'program setting'],
  // transport and signing settings: none runs a program in the flows used here, but they weaken or redirect them (certificate checks, extra headers, cookies, proxies, signing, credentials)
  [/^(https?\..*|credential\..*|gpg\..*|trailer\..*|protocol\..*|commit\.template)$/, 'transport, credential or signing setting'],
  [/^extensions\.worktreeconfig$/, 'per-worktree configuration'], [/^(submodule\..*\.(update|url|path)|submodule\.recurse)$/, 'submodule setting'],
];
// The check asks GIT ITSELF what the repository's configuration says (`git config --list --show-origin -z`, includes not expanded), so
// there is no second parser that could read a file differently from git (a UTF-8 BOM, line continuations, odd quoting ...).
// It also refuses the structures that make git consult configuration we do not inspect: linked worktrees (commondir, config.worktree),
// extensions.worktreeConfig, and submodules (each has its own config and runs its own git).
const cfgCache = new Map(); // dir -> {sig, result}: the listing is only redone when .git/config changes
// native realpath: Windows 8.3 short names (RUNNER~1) and drive-letter case resolve to the long form git prints; on Windows the comparison ignores case (found by the real-Windows CI run)
const samePath = (a, b) => { const r = x => fs.realpathSync.native(x); return process.platform === 'win32' ? r(a).toLowerCase() === r(b).toLowerCase() : r(a) === r(b); };
async function configProblem(dir) {
  const gitDir = path.join(dir, '.git');
  let st;
  try { st = fs.lstatSync(gitDir); } catch { return 'This folder is not a git repository.'; }
  if (!st.isDirectory()) return 'This folder\'s .git is a link or a file, not a directory; for safety only plain repositories are opened.';
  for (const [rel, what] of [['commondir', 'shares its configuration with another repository (a linked worktree)'], ['config.worktree', 'has a per-worktree configuration file'], ['modules', 'contains submodules'], ['gitdir', 'is a linked worktree']])
    if (fs.existsSync(path.join(gitDir, rel))) return `This repository ${what}; for safety only plain repositories without submodules are opened.`;
  if (fs.existsSync(path.join(dir, '.gitmodules'))) return 'This repository contains submodules; for safety only plain repositories without submodules are opened.';
  let sig = ''; try { const c = fs.statSync(path.join(gitDir, 'config')); sig = `${c.size}:${c.mtimeMs}:${c.ino}`; } catch { /* no config file */ }
  const hit = cfgCache.get(dir);
  if (hit && hit.sig === sig) return hit.result;
  // git must be using THIS repository (pinned already; verified anyway), and a folder that is not a valid repository is refused here
  const where = await run(dir, ['rev-parse', '--absolute-git-dir'], { check: false, allowFail: true });
  if (where.code !== 0 || !samePath(where.stdout.trim(), gitDir)) return 'This folder is not a valid git repository (git would have used a different one).';
  const list = async scope => (await run(dir, ['config', ...scope, '--list', '--show-origin', '-z', '--no-includes'], { check: false, allowFail: true })).stdout.split('\0');
  const trusted = new Set(); // the user's OWN global and system config files are theirs to trust
  for (const scope of [['--global'], ['--system']]) { const o = await list(scope); for (let i = 0; i + 1 < o.length; i += 2) if (o[i].startsWith('file:')) trusted.add(path.resolve(dir, o[i].slice(5))); }
  const out = await list([]);
  let result = null;
  for (let i = 0; i + 1 < out.length && !result; i += 2) {
    const origin = out[i], nl = out[i + 1].indexOf('\n'), key = (nl < 0 ? out[i + 1] : out[i + 1].slice(0, nl)).toLowerCase();
    if (origin.startsWith('command line:')) continue; // our own -c settings
    if (!origin.startsWith('file:')) { result = `This repository's configuration comes from an unexpected place (${origin.split(':')[0]}); refusing it.`; break; }
    const abs = path.resolve(dir, origin.slice(5)), inside = abs.startsWith(gitDir + path.sep);
    if (!inside && !trusted.has(abs)) { result = `Configuration is being read from ${abs}, which is neither this repository nor your own git settings; refusing it.`; break; }
    if (!inside) continue;
    const hitKey = DANGEROUS.find(([re]) => re.test(key));
    if (hitKey) result = `This repository's configuration sets "${key}" (${hitKey[1]}), which can run programs or redirect git. Open it only if you made it yourself; remove that setting from .git/config first.`;
  }
  cfgCache.set(dir, { sig, result });
  return result;
}

// ---------------- running git ----------------
let hooksDir = null;
const emptyHooks = () => { if (!hooksDir) { hooksDir = fs.mkdtempSync(path.join(os.tmpdir(), 'er-nohooks-')); } return hooksDir; };
function cleanEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('GIT_') || k === 'GIT_SSH' || k === 'GIT_SSH_COMMAND') env[k] = v;
  return Object.assign(env, { GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND || 'ssh -o BatchMode=yes', LC_ALL: 'C' });
}
const baseArgs = pin => [...(pin ? [`--git-dir=${path.join(pin, '.git')}`, `--work-tree=${pin}`] : []), '--no-pager', '-c', 'core.fsmonitor=false', '-c', `core.hooksPath=${emptyHooks()}`, '-c', 'core.pager=cat', '-c', 'core.autocrlf=false',
  '-c', 'core.quotePath=false', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', '-c', 'protocol.ext.allow=never', '-c', 'advice.detachedHead=false', '-c', 'submodule.recurse=false', '-c', 'status.submoduleSummary=false'];
const scrubHost = s => String(s || '').replace(/(:\/\/)[^/\s]*@/g, '$1***@'); // only up to the first /: keeps a folder address whole, so approvals never merge two folders
// never echo credentials in an address: hide up to the line's LAST @, as a password may hold @, / or spaces (file:// has none). No .* regex: a server controls this text and it would freeze the app
const scrub = s => String(s || '').split('\n').map(line => {
  const at = line.lastIndexOf('@');
  for (let i = line.indexOf('://'); i >= 0 && i + 3 < at; i = line.indexOf('://', i + 3))
    if (line[i + 3] !== '/' && line.slice(Math.max(0, i - 4), i).toLowerCase() !== 'file') return line.slice(0, i + 3) + '***' + line.slice(at);
  return scrubHost(line);
}).join('\n');

// git's absolute path, found once. A bare name is looked up in the working folder first on Windows, and the working folder of these commands is somebody's project folder: it may hold its own git.exe.
let gitExe = null, gitPath = null; // (looked up again only if PATH itself changed)
function resolveGit() {
  if (gitPath !== process.env.PATH) { gitPath = process.env.PATH; gitExe = null; }
  if (gitExe) return gitExe;
  const exts = process.platform === 'win32' ? ['.exe', '.com'] : [''];
  for (const d of (process.env.PATH || '').split(path.delimiter)) {
    if (!d || !path.isAbsolute(d)) continue; // an empty or relative entry means "here"
    for (const x of exts) { const f = path.join(d, 'git' + x); try { if (fs.statSync(f).isFile()) { fs.accessSync(f, fs.constants.X_OK); return (gitExe = f); } } catch { /* not here */ } }
  }
  return null;
}
// For a remote that is a folder, git runs the OTHER repository's receive-pack / upload-pack, which honours that repository's hooks and configuration (and git does not hand our -c settings on to it).
// So the program is named here: our own git, with an empty hooks folder and the settings that run a command (core.alternateRefsCommand) or check files out (receive.denyCurrentBranch=updateInstead) overridden.
const shq = x => `'${x.replace(/'/g, "'\\''")}'`, shPath = x => (process.platform === 'win32' ? x.replace(/\\/g, '/') : x);
const localProgram = program => `${shq(shPath(resolveGit()))} -c core.hooksPath=${shq(shPath(emptyHooks()))} -c ${shq('core.alternateRefsCommand=exit 0 #')} -c core.fsmonitor=false -c receive.denyCurrentBranch=refuse ${program}`;
async function localTransport(dir, remote, flag) { // [] unless `remote` is a folder; flag: --receive-pack (push) or --upload-pack (fetch, clone)
  const push = flag === '--receive-pack', u = (await run(dir, ['remote', 'get-url', ...(push ? ['--push', '--all'] : []), remote], { allowFail: true })).stdout.replace(/\n$/, ''); // no trim: an address made of blanks is a real folder
  // git pushes to EVERY address of a remote, but only the first is shown and approved: a hidden second one could be a folder whose hooks would run
  if (u.includes('\n')) throw new Error(`The remote "${remote}" has more than one address, so a push would also go to ones you cannot see. Remove the extra "url =" lines from .git/config first.`);
  return u && isLocalRemote(u) ? [`${flag}=${localProgram(push ? 'receive-pack' : 'upload-pack')}`] : [];
}

// pin: git is told exactly which repository to use, so it can never "discover" another one by walking up from dir (an invalid .git would
// otherwise make git silently use a PARENT repository, with a configuration nobody checked). ceiling: discovery may not climb above dir either.
// git starts in the system's temp folder, never in the project folder (-C moves it there), and by its absolute path.
async function run(dir, args, { input, timeout = 60000, allowFail = false, buffer = false, check = true, extra = [], pin = true, ceiling = true } = {}) {
  if (check) { const bad = await configProblem(dir); if (bad) throw new Error(bad); }
  return new Promise((resolve, reject) => {
    const git = resolveGit(); if (!git) return reject(new Error('Git is not installed (or not on the PATH). Install git to use version control.'));
    const env = cleanEnv(); if (ceiling) env.GIT_CEILING_DIRECTORIES = path.dirname(dir);
    const child = execFile(git, ['-C', dir, ...baseArgs(pin ? dir : null), ...extra, ...args], { cwd: os.tmpdir(), env, timeout, maxBuffer: 128 * 1024 * 1024, encoding: buffer ? 'buffer' : 'utf8', windowsHide: true }, (err, stdout, stderr) => {
      if (!err) return resolve({ code: 0, stdout, stderr: String(stderr || '') });
      if (allowFail && typeof err.code === 'number') return resolve({ code: err.code, stdout, stderr: String(stderr || '') });
      if (err.code === 'ENOENT') return reject(new Error('Git is not installed (or not on the PATH). Install git to use version control.'));
      if (err.killed) return reject(new Error(`git ${args[0]} timed out after ${timeout / 1000} s.`));
      const msg = scrub(String(stderr || err.message).trim().split('\n').filter(l => l.trim()).slice(0, 4).join(' '));
      return reject(new Error(msg || `git ${args[0]} failed.`));
    });
    child.stdin.on('error', () => {}); child.stdin.end(input === undefined ? '' : input);
  });
}

// ---------------- the worktree <-> files ----------------
function realDirs(dir, rels = []) { // folders this format owns (and the lock folder) must be real directories, never symlinks (a symlink would let a hostile repo make us write elsewhere)
  const parents = rels.flatMap(r => r.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'))); // every folder above a file about to be written (owned/<id>/...)
  for (const d of new Set([...REPO.DIRS, 'locks', 'owned', ...parents])) {
    const p = path.join(dir, d);
    let st; try { st = fs.lstatSync(p); } catch { continue; }
    if (!st.isDirectory()) throw new Error(`"${d}" in this repository is a link or a file, not a folder; refusing to touch it.`);
  }
}
// Make the worktree's managed files exactly `files` (Map path -> text). Returns the paths that changed.
function writeWorktree(dir, files) {
  realDirs(dir, [...files.keys()]); // all checked before the first write
  const changed = [];
  for (const [rel, text] of files) {
    if (!REPO.isManaged(rel)) throw new Error('internal: refusing to write ' + rel);
    const p = path.join(dir, rel);
    let cur = null; try { const st = fs.lstatSync(p); cur = st.isSymbolicLink() ? 'link' : fs.readFileSync(p, 'utf8'); } catch { /* new file */ }
    if (cur === text) continue;
    fs.mkdirSync(path.dirname(p), { recursive: true });
    if (cur === 'link') fs.rmSync(p);
    fs.writeFileSync(p, text); changed.push(rel);
  }
  for (const rel of listManaged(dir)) if (!files.has(rel)) { fs.rmSync(path.join(dir, rel)); changed.push(rel); }
  return changed;
}
function listManaged(dir) {
  const out = [];
  if (fs.existsSync(path.join(dir, 'model.json'))) out.push('model.json');
  for (const d of REPO.DIRS) {
    let names; try { realDirs(dir); names = fs.readdirSync(path.join(dir, d)); } catch { continue; }
    for (const n of names) if (REPO.isManaged(`${d}/${n}`)) out.push(`${d}/${n}`);
  }
  return out;
}
const MAX_FILE = 5 * 1024 * 1024, MAX_FILES = 60000;
function readWorktree(dir) {
  realDirs(dir);
  const files = new Map(), paths = listManaged(dir);
  if (paths.length > MAX_FILES) throw new Error('This repository has too many files to open.');
  for (const rel of paths) {
    const p = path.join(dir, rel), st = fs.lstatSync(p);
    if (!st.isFile() || st.size > MAX_FILE) continue; // links and oversized files are ignored, never followed
    files.set(rel, fs.readFileSync(p, 'utf8'));
  }
  return files;
}

// ---------------- repository operations ----------------
function checkDir(dir) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new Error('Not a folder.');
  const st = fs.statSync(dir);
  if (!st.isDirectory()) throw new Error('Not a folder.');
  return fs.realpathSync(dir);
}
const isRepo = dir => { try { return fs.lstatSync(path.join(dir, '.git')).isDirectory(); } catch { return false; } };

async function init(dir) {
  dir = checkDir(dir);
  if (!isRepo(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) throw new Error('This folder\'s .git is not a plain directory.');
    // a folder inside ANOTHER repository would silently use the parent: refuse unless it is itself the root
    const parent = await run(dir, ['rev-parse', '--show-toplevel'], { allowFail: true, check: false, pin: false, ceiling: false }); // looks upward ON PURPOSE
    if (parent.code === 0) throw new Error(`This folder is inside another git repository (${parent.stdout.trim()}). Choose a folder that is not.`);
    await run(dir, ['init', '--quiet'], { check: false, pin: false });
    await run(dir, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  }
  const attrs = path.join(dir, '.gitattributes');
  if (!fs.existsSync(attrs)) { // a link that points at nothing yet would create a file wherever it points ('wx' alone does not stop that on Windows)
    if (fs.lstatSync(attrs, { throwIfNoEntry: false })) throw new Error('".gitattributes" in this repository is a link that leads nowhere; refusing to write through it.');
    fs.writeFileSync(attrs, '*.json text eol=lf\n', { flag: 'wx' }); // identical bytes on every OS => no spurious diffs
  }
  return dir;
}
async function branchName(dir) { const r = await run(dir, ['symbolic-ref', '--short', '-q', 'HEAD'], { allowFail: true }); return r.code === 0 ? r.stdout.trim() : null; }
async function headHash(dir) { const r = await run(dir, ['rev-parse', '--verify', '-q', 'HEAD'], { allowFail: true }); return r.code === 0 ? r.stdout.trim() : null; }

// Parse `git status --porcelain -z` into [{path, x, y}] (x: index, y: worktree).
const parseStatus = out => { const parts = out.split('\0').filter(Boolean), res = []; for (let i = 0; i < parts.length; i++) { const e = parts[i]; res.push({ x: e[0], y: e[1], path: e.slice(3) }); if (e[0] === 'R' || e[0] === 'C') i++; } return res; };
const mine = p => REPO.isManaged(p) || p === '.gitattributes' || /^locks\/[\w-]{1,64}\.json$/.test(p);

// Sync the worktree to `files` and report what differs from the last commit.
async function status(dir, files) {
  dir = checkDir(dir);
  const merging = fs.existsSync(path.join(dir, '.git', 'MERGE_HEAD'));
  if (files && !merging) writeWorktree(dir, files); // while a merge is in progress the working files hold conflict markers: never overwrite them
  const st = await run(dir, ['status', '--porcelain', '-z', '--untracked-files=all', '--ignore-submodules=all']);
  return { dir, branch: await branchName(dir), head: await headHash(dir), merging, changes: parseStatus(st.stdout).filter(c => mine(c.path)) };
}

async function commit(dir, files, message, author) {
  dir = checkDir(dir);
  message = oneLine(message.split('\n')[0], 'commit message', 200) + (message.includes('\n') ? '\n\n' + message.split('\n').slice(1).join('\n').slice(0, 4000) : '');
  author = authorOf(author);
  const s = await status(dir, files);
  if (s.merging) throw new Error('A merge is in progress: resolve the conflicts (or abort the merge) before committing.');
  if (!s.changes.length) return { committed: false, head: s.head };
  const held = await lockedByOthers(dir, s.changes, files, author);
  if (held.length) throw new Error(`Locked by someone else, so these cannot be committed: ${held.join('; ')}. Ask them to unlock, break the lock on purpose, or undo your change to ${held.length === 1 ? 'it' : 'them'}.`);
  for (let i = 0; i < s.changes.length; i += 100) await run(dir, ['add', '-A', '--', ...s.changes.slice(i, i + 100).map(c => c.path)]);
  const staged = await run(dir, ['diff', '--cached', '--quiet'], { allowFail: true });
  if (staged.code === 0) return { committed: false, head: s.head };
  await run(dir, ['commit', '--quiet', '-F', '-'], { input: message, extra: ['-c', `user.name=${author.name}`, '-c', `user.email=${author.email}`] });
  return { committed: true, head: await headHash(dir), branch: await branchName(dir) };
}

async function log(dir, limit = 200) {
  dir = checkDir(dir);
  if (!(await headHash(dir))) return [];
  limit = Math.min(Math.max(parseInt(limit, 10) || 200, 1), 1000);
  const r = await run(dir, ['log', `-n${limit}`, '--format=%H%x1f%an%x1f%ae%x1f%aI%x1f%s%x1f%D%x1e']);
  return r.stdout.split('\x1e').map(s => s.replace(/^\n/, '')).filter(Boolean).map(rec => {
    const [hash, an, ae, date, subject, refs] = rec.split('\x1f');
    return { hash, author: an, email: ae, date, subject, tags: (refs || '').split(', ').filter(x => x.startsWith('tag: ')).map(x => x.slice(5)), current: /HEAD/.test(refs || '') };
  });
}

// All files of a version, read with ONE git process (cat-file --batch). Only owned paths; size-capped.
async function readAt(dir, rev) {
  dir = checkDir(dir); rev = /^[0-9a-f]{7,40}$/.test(rev) ? rev : hashOf(rev);
  const ls = await run(dir, ['ls-tree', '-r', '-z', '--name-only', rev]);
  const paths = ls.stdout.split('\0').filter(p => p && REPO.isManaged(p));
  if (paths.length > MAX_FILES) throw new Error('This version has too many files.');
  const files = new Map();
  if (!paths.length) return files;
  const out = (await run(dir, ['cat-file', '--batch'], { input: paths.map(p => `${rev}:${p}\n`).join(''), buffer: true })).stdout;
  let pos = 0;
  for (const p of paths) {
    const nl = out.indexOf(10, pos), header = out.toString('latin1', pos, nl).split(' ');
    if (header[1] === 'missing') { pos = nl + 1; continue; }
    const size = parseInt(header[2], 10), start = nl + 1;
    if (!Number.isFinite(size) || size < 0) throw new Error('Unexpected output from git.');
    if (size <= MAX_FILE) files.set(p, out.toString('utf8', start, start + size));
    pos = start + size + 1;
  }
  return files;
}

async function tag(dir, name, hash, message) {
  dir = checkDir(dir); name = refName(name, 'label'); hash = hashOf(hash); message = oneLine(message || name, 'label note', 200);
  const exists = await run(dir, ['rev-parse', '--verify', '-q', `refs/tags/${name}`], { allowFail: true });
  if (exists.code === 0) throw new Error(`There is already a label called "${name}".`);
  await run(dir, ['tag', '-a', name, '-m', message, hash], { extra: ['-c', 'user.name=Archos DataLabs', '-c', 'user.email=archos-datalabs@localhost'] });
  return true;
}
async function untag(dir, name) { dir = checkDir(dir); name = refName(name, 'label'); await run(dir, ['tag', '-d', name]); return true; }


// ================= collaboration (6c) =================
const remoteName = s => { if (typeof s !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,30}$/.test(s)) throw new Error('Invalid remote name: use letters, digits and . _ -'); return s; };
const NET = 180000;
async function remotes(dir) {
  dir = checkDir(dir);
  const names = (await run(dir, ['remote'])).stdout.split('\n').filter(Boolean);
  const out = [];
  for (const n of names) { const u = await run(dir, ['remote', 'get-url', n], { allowFail: true }); const raw = u.stdout.replace(/\n$/, ''); out.push({ name: n, url: (isLocalRemote(raw) ? scrubHost : scrub)(raw) }); }
  return out;
}
async function addRemote(dir, name, url) {
  dir = checkDir(dir); name = remoteName(name); url = remoteUrl(url);
  if ((await remotes(dir)).some(r => r.name === name)) throw new Error(`There is already a remote called "${name}".`);
  await run(dir, ['remote', 'add', name, url]);
  return remotes(dir);
}
async function removeRemote(dir, name) { dir = checkDir(dir); name = remoteName(name); await run(dir, ['remote', 'remove', name]); return remotes(dir); }

// Clone into an EMPTY folder. The address is validated first; submodules are never fetched.
async function clone(url, dest) {
  url = remoteUrl(url); dest = checkDir(dest);
  if (fs.readdirSync(dest).length) throw new Error('Choose an empty folder to clone into.');
  await run(dest, ['clone', '--no-recurse-submodules', '--quiet', ...(isLocalRemote(url) ? [`--upload-pack=${localProgram('upload-pack')}`] : []), '--', url, '.'], { check: false, pin: false, timeout: 300000 });
  if (!isRepo(dest)) throw new Error('The clone did not produce a repository.');
  const bad = await configProblem(dest); // a fresh clone cannot carry config, but never assume
  if (bad) throw new Error(bad);
  return dest;
}

const friendly = e => { throw new Error(/non-fast-forward|fetch first|\(rejected\)|rejected/i.test(e.message) ? 'The remote has newer changes. Pull first, then push.' : e.message); };
async function fetchRemote(dir, remote) {
  dir = checkDir(dir); remote = remoteName(remote);
  await run(dir, ['fetch', '--prune', '--no-recurse-submodules', ...(await localTransport(dir, remote, '--upload-pack')), remote], { timeout: NET });
  return syncState(dir, remote);
}
// Where this branch stands against the remote's copy (after a fetch): {branch, remote, hasRemoteBranch, ahead, behind}.
async function syncState(dir, remote) {
  dir = checkDir(dir); remote = remoteName(remote);
  const branch = await branchName(dir), merging = fs.existsSync(path.join(dir, '.git', 'MERGE_HEAD'));
  if (!branch) return { branch: null, remote, hasRemoteBranch: false, ahead: 0, behind: 0, merging };
  const ref = `refs/remotes/${remote}/${refName(branch, 'branch')}`;
  const has = await run(dir, ['rev-parse', '--verify', '-q', ref], { allowFail: true });
  if (has.code !== 0) return { branch, remote, hasRemoteBranch: false, ahead: (await headHash(dir)) ? 1 : 0, behind: 0, merging };
  const head = await headHash(dir);
  if (!head) return { branch, remote, hasRemoteBranch: true, ahead: 0, behind: 1, merging };
  const c = (await run(dir, ['rev-list', '--left-right', '--count', `HEAD...${ref}`])).stdout.trim().split(/\s+/).map(Number);
  return { branch, remote, hasRemoteBranch: true, ahead: c[0], behind: c[1], merging };
}
async function push(dir, remote) {
  dir = checkDir(dir); remote = remoteName(remote);
  if (fs.existsSync(path.join(dir, '.git', 'MERGE_HEAD'))) throw new Error('Finish or abort the merge in progress first.');
  const branch = await branchName(dir); if (!branch || !(await headHash(dir))) throw new Error('There is nothing to push yet: commit a version first.');
  try { await run(dir, ['push', '--follow-tags', '-u', ...(await localTransport(dir, remote, '--receive-pack')), remote, `refs/heads/${refName(branch, 'branch')}:refs/heads/${branch}`], { timeout: NET }); } catch (e) { friendly(e); }
  return syncState(dir, remote);
}

const ownedClean = async dir => (await status(dir, null)).changes; // changes to files this format owns
const isAncestor = async (dir, a, b) => (await run(dir, ['merge-base', '--is-ancestor', a, b], { allowFail: true })).code === 0;
// Pull = fetch, then bring the remote's work in. NOTHING is committed until the result has been checked as a model:
//   up-to-date | fast-forward | merged (clean) | conflicts (merge left in progress for resolve()).
// `accept(files)` validates a candidate file set as a model (throws with the reason if it is not one). author makes the merge commit.
async function pull(dir, remote, author, accept) {
  dir = checkDir(dir); remote = remoteName(remote); author = authorOf(author);
  if (fs.existsSync(path.join(dir, '.git', 'MERGE_HEAD'))) throw new Error('A merge is already in progress: finish or abort it first.');
  if ((await ownedClean(dir)).length) throw new Error('You have uncommitted changes. Commit them (or restore a version) before pulling.');
  await run(dir, ['fetch', '--prune', '--no-recurse-submodules', ...(await localTransport(dir, remote, '--upload-pack')), remote], { timeout: NET });
  const branch = refName(await branchName(dir) || '', 'branch'), ref = `refs/remotes/${remote}/${branch}`;
  if ((await run(dir, ['rev-parse', '--verify', '-q', ref], { allowFail: true })).code !== 0) return { status: 'up-to-date', note: `The remote has no branch "${branch}" yet.` };
  return integrate(dir, ref, `${remote}/${branch}`, author, accept);
}
// Bring `ref` into the current branch: up-to-date | fast-forward | merged (clean) | conflicts. Used for a remote's branch and for a local one.
async function integrate(dir, ref, label, author, accept) {
  const head = await headHash(dir);
  const theirs = (await run(dir, ['rev-parse', ref])).stdout.trim();
  if (head === theirs || (head && await isAncestor(dir, theirs, head))) return { status: 'up-to-date' };
  if (!head || await isAncestor(dir, head, theirs)) { // nothing of ours to combine: a fast-forward
    accept(await readAt(dir, theirs));
    await run(dir, ['merge', '--ff-only', '--quiet', ref], { extra: ['-c', `user.name=${author.name}`, '-c', `user.email=${author.email}`] });
    return { status: 'fast-forward', head: await headHash(dir) };
  }
  const who = ['-c', `user.name=${author.name}`, '-c', `user.email=${author.email}`]; // git wants an identity for any merge, even with --no-commit
  const m = await run(dir, ['merge', '--no-commit', '--no-ff', '--quiet', ref], { allowFail: true, extra: who });
  if (m.code !== 0) {
    const files = await unmerged(dir);
    if (!files.length) { await run(dir, ['merge', '--abort'], { allowFail: true }); throw new Error(scrub(m.stderr.trim() || 'The merge failed.')); }
    return { status: 'conflicts', files };
  }
  try { accept(readWorktree(dir)); } catch (e) { // textually clean, but not a model any more: undo it completely
    await run(dir, ['merge', '--abort'], { allowFail: true });
    throw new Error(`The two sets of changes merge cleanly as text but do not make a valid model (${e.message}). Nothing was merged. Ask the other person to sync, or compare the versions.`);
  }
  await run(dir, ['commit', '--quiet', '-F', '-'], { input: `Merge ${label}`, extra: ['-c', `user.name=${author.name}`, '-c', `user.email=${author.email}`] });
  return { status: 'merged', head: await headHash(dir) };
}

async function unmerged(dir) {
  const out = (await run(dir, ['diff', '--name-only', '--diff-filter=U', '-z', '--ignore-submodules=all'])).stdout.split('\0').filter(Boolean);
  return out;
}
// The two sides of every conflicted file: [{path, ours: text|null, theirs: text|null, managed}] (null = deleted on that side).
async function conflicts(dir) {
  dir = checkDir(dir);
  if (!fs.existsSync(path.join(dir, '.git', 'MERGE_HEAD'))) throw new Error('No merge is in progress.');
  const out = [];
  for (const p of await unmerged(dir)) {
    if (!/^[\w./-]+$/.test(p) || p.includes('..')) throw new Error('Unexpected file name in the conflict list.');
    const side = async n => { const r = await run(dir, ['show', `:${n}:${p}`], { allowFail: true, buffer: true }); return r.code === 0 && r.stdout.length <= MAX_FILE ? r.stdout.toString('utf8') : null; };
    out.push({ path: p, ours: await side(2), theirs: await side(3), managed: REPO.isManaged(p) });
  }
  return out;
}
// choices: {path: 'ours' | 'theirs'}. The chosen versions are checked as a model BEFORE anything is staged or committed.
async function resolve(dir, choices, author, accept) {
  dir = checkDir(dir); author = authorOf(author);
  const list = await conflicts(dir);
  if (list.some(c => !c.managed)) throw new Error('This merge conflicts on files that are not part of the model. Abort it and resolve it with git.');
  for (const c of list) if (choices[c.path] !== 'ours' && choices[c.path] !== 'theirs') throw new Error(`Choose a side for ${c.path}.`);
  const files = readWorktree(dir); // everything that merged cleanly...
  for (const c of list) { const text = c[choices[c.path]]; if (text === null) files.delete(c.path); else files.set(c.path, text); } // ...plus the chosen side of each conflict
  try { accept(files); } catch (e) { throw new Error(`That combination is not a valid model (${e.message}). Choose differently, or abort the merge.`); }
  for (const c of list) {
    if (c[choices[c.path]] === null) await run(dir, ['rm', '-q', '-f', '--', c.path]);
    else { await run(dir, ['checkout', `--${choices[c.path]}`, '--', c.path]); await run(dir, ['add', '--', c.path]); }
  }
  const left = await unmerged(dir); if (left.length) throw new Error('Some conflicts are still unresolved.');
  await run(dir, ['commit', '--quiet', '-F', '-'], { input: `Merge (resolved ${list.length} conflict${list.length === 1 ? '' : 's'})`, extra: ['-c', `user.name=${author.name}`, '-c', `user.email=${author.email}`] });
  return { head: await headHash(dir) };
}
async function abortMerge(dir) { dir = checkDir(dir); await run(dir, ['merge', '--abort']); return true; }

// ================= branches =================
// Local branches, plus branches that exist only on a remote (after a fetch): [{name, current, hash, remote?: 'origin'}].
async function branches(dir) {
  dir = checkDir(dir);
  const cur = await branchName(dir), out = [];
  const fmt = '%(refname)%00%(objectname)%00';
  for (const l of (await run(dir, ['for-each-ref', `--format=${fmt}`, 'refs/heads'])).stdout.split('\n').filter(Boolean)) {
    const [ref, hash] = l.split('\0'); const name = ref.slice('refs/heads/'.length);
    out.push({ name, current: name === cur, hash });
  }
  const have = new Set(out.map(b => b.name));
  for (const l of (await run(dir, ['for-each-ref', `--format=${fmt}`, 'refs/remotes'])).stdout.split('\n').filter(Boolean)) {
    const [ref, hash] = l.split('\0'), m = /^refs\/remotes\/([^/]+)\/(.+)$/.exec(ref);
    if (m && m[2] !== 'HEAD' && !have.has(m[2])) { have.add(m[2]); out.push({ name: m[2], current: false, hash, remote: m[1] }); }
  }
  return out.sort((a, b) => b.current - a.current || a.name.localeCompare(b.name));
}
const MERGING = dir => fs.existsSync(path.join(dir, '.git', 'MERGE_HEAD'));
// A new branch from the current version; you end up on it. Uncommitted changes come along (they are simply not committed yet).
async function createBranch(dir, name) {
  dir = checkDir(dir); name = refName(name, 'branch name');
  if (MERGING(dir)) throw new Error('A merge is in progress: finish or abort it first.');
  if (!(await headHash(dir))) throw new Error('Commit a first version before creating a branch.');
  if ((await run(dir, ['rev-parse', '--verify', '-q', `refs/heads/${name}`], { allowFail: true })).code === 0) throw new Error(`There is already a branch called "${name}".`);
  await run(dir, ['checkout', '--quiet', '-b', name, '--']);
  return { branch: await branchName(dir), head: await headHash(dir) };
}
// Move to another branch. Refused with uncommitted changes (they would be lost or tangled). The target is checked as a model FIRST.
async function switchBranch(dir, name, accept) {
  dir = checkDir(dir); name = refName(name, 'branch name');
  if (MERGING(dir)) throw new Error('A merge is in progress: finish or abort it first.');
  if ((await ownedClean(dir)).length) throw new Error('You have uncommitted changes. Commit them first (a branch only holds committed versions).');
  const local = await run(dir, ['rev-parse', '--verify', '-q', `refs/heads/${name}^{commit}`], { allowFail: true });
  if (local.code === 0) {
    if (name === await branchName(dir)) return { branch: name, head: await headHash(dir) };
    accept(await readAt(dir, local.stdout.trim()));
    await run(dir, ['checkout', '--quiet', name, '--']);
  } else {
    const found = (await branches(dir)).find(b => b.name === name && b.remote);
    if (!found) throw new Error(`There is no branch called "${name}".`);
    accept(await readAt(dir, found.hash));
    await run(dir, ['checkout', '--quiet', '--track', '-b', name, `refs/remotes/${found.remote}/${name}`]); // a local copy that follows the remote's
  }
  return { branch: await branchName(dir), head: await headHash(dir) };
}
async function deleteBranch(dir, name) { // -d: git itself refuses a branch whose work is not merged anywhere
  dir = checkDir(dir); name = refName(name, 'branch name');
  if (name === await branchName(dir)) throw new Error('You are on this branch. Switch to another one first.');
  await run(dir, ['branch', '-d', '--', name]);
  return true;
}
// Merge another local branch into the current one (same rules as a pull: nothing is committed until the result is a valid model).
async function mergeBranch(dir, name, author, accept) {
  dir = checkDir(dir); name = refName(name, 'branch name'); author = authorOf(author);
  if (MERGING(dir)) throw new Error('A merge is already in progress: finish or abort it first.');
  if ((await ownedClean(dir)).length) throw new Error('You have uncommitted changes. Commit them before merging.');
  if (name === await branchName(dir)) throw new Error('That is the branch you are on.');
  const ref = `refs/heads/${name}`;
  if ((await run(dir, ['rev-parse', '--verify', '-q', ref], { allowFail: true })).code !== 0) throw new Error(`There is no local branch called "${name}". Switch to it once first.`);
  return integrate(dir, ref, name, author, accept);
}

// ================= locks (enforced when you commit) =================
// What the commit would change that someone ELSE has locked: an entity's own file, and a relationship or lineage mapping that touches the entity.
// Git itself cannot stop anyone, so this is enforced by this app when it commits. -> ['Customer (locked by Ada)', 'a relationship with Customer (locked by Ada)']
async function lockedByOthers(dir, changes, files, author) {
  const locks = readLocks(dir), out = new Set();
  const nameOf = id => { try { return JSON.parse(files.get(`entities/${id}.json`)).n || id; } catch { return id; } }; // a removed entity has no file: shown by id
  const ends = o => (!o || typeof o !== 'object' ? [] : [o.p, o.c, o.from && o.from.e, o.to && o.to.e].filter(x => typeof x === 'string' && /^[\w-]{1,64}$/.test(x)));
  const parse = t => { try { return JSON.parse(t); } catch { return null; } };
  for (const c of changes) {
    const own = /^entities\/([\w-]{1,64})\.json$/.exec(c.path);
    const rel = /^(relationships|flows)\/[\w-]{1,64}\.json$/.exec(c.path);
    const ids = new Set(own ? [own[1]] : []);
    if (rel) { // the new text, and the old one (a deleted or re-pointed relationship touches the entities it used to join)
      ends(parse(files.get(c.path))).forEach(i => ids.add(i));
      const old = await run(dir, ['show', `HEAD:${c.path}`], { allowFail: true }); if (old.code === 0) ends(parse(old.stdout)).forEach(i => ids.add(i));
    }
    for (const id of ids) {
      const l = locks[id]; if (!l || l.owner.email === author.email) continue;
      out.add(`${rel ? (rel[1] === 'flows' ? 'a lineage mapping with ' : 'a relationship with ') : ''}${nameOf(id)} (locked by ${l.owner.name})`);
    }
  }
  return [...out];
}

// ================= advisory locks =================
// locks/<id>.json = {id, owner:{name,email}, since}. The app enforces them when it commits (see lockedByOthers); git itself does not.
const LOCK_FILE = /^locks\/([\w-]{1,64})\.json$/;
function readLocks(dir) {
  dir = checkDir(dir);
  const d = path.join(dir, 'locks'), out = Object.create(null); // no prototype: an object id like "constructor" must not find an inherited property
  let st; try { st = fs.lstatSync(d); } catch { return out; }
  if (!st.isDirectory()) return out; // a symlinked/odd folder is ignored, never followed
  for (const n of fs.readdirSync(d)) {
    const m = LOCK_FILE.exec('locks/' + n); if (!m) continue;
    try {
      const p = path.join(d, n), fst = fs.lstatSync(p); if (!fst.isFile() || fst.size > 4096) continue;
      const o = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (o && o.id === m[1] && o.owner && typeof o.owner.name === 'string' && typeof o.owner.email === 'string' && typeof o.since === 'string') out[m[1]] = { owner: { name: o.owner.name.slice(0, 100), email: o.owner.email.slice(0, 200) }, since: o.since.slice(0, 40) };
    } catch { /* a damaged lock file is ignored */ }
  }
  return out;
}
async function lock(dir, id, author, release, force) {
  dir = checkDir(dir); author = authorOf(author);
  if (typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id)) throw new Error('Invalid object.');
  if (fs.existsSync(path.join(dir, '.git', 'MERGE_HEAD'))) throw new Error('A merge is in progress: finish or abort it first.');
  const rel = `locks/${id}.json`, cur = readLocks(dir)[id], me = cur && cur.owner.email === author.email;
  if (release) { if (!cur) return readLocks(dir); if (!me && !force) throw new Error(`Locked by ${cur.owner.name}. Only they can unlock it (or break the lock).`); }
  else if (cur && !me) throw new Error(`Already locked by ${cur.owner.name} since ${cur.since}.`);
  realDirs(dir);
  const p = path.join(dir, rel);
  const st = fs.lstatSync(p, { throwIfNoEntry: false });
  if (st && !st.isFile()) throw new Error(`"${rel}" in this repository is a link or a folder, not a file; refusing to touch it.`);
  if (release) fs.rmSync(p, { force: true });
  else { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, REPO.stable({ id, owner: author, since: new Date().toISOString() })); }
  await run(dir, ['add', '-A', '--', rel]);
  if ((await run(dir, ['diff', '--cached', '--quiet', '--', rel], { allowFail: true })).code !== 0)
    await run(dir, ['commit', '--quiet', '-F', '-', '--', rel], { input: `${release ? 'Unlock' : 'Lock'} ${id}`, extra: ['-c', `user.name=${author.name}`, '-c', `user.email=${author.email}`] }); // only the lock file: other staged work is untouched
  return readLocks(dir);
}

module.exports = { isLocalRemote, resolveGit, remoteName, remotes, addRemote, removeRemote, clone, fetchRemote, syncState, push, pull, conflicts, resolve, abortMerge, branches, createBranch, switchBranch, deleteBranch, mergeBranch, readLocks, lock, refName, hashOf, remoteUrl, authorOf, configProblem, run, init, isRepo, status, commit, log, readAt, tag, untag, readWorktree, writeWorktree, listManaged, branchName, headHash, checkDir, parseStatus, mine, scrub, oneLine };
