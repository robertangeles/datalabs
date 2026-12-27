// DR-27–29: main-process only. The caller supplies trusted metadata, never a renderer event or a provider response.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHmac, createSecretKey } = require('node:crypto');
const { types } = require('node:util');
const { redactQuestion } = require('./ai-redact');

const { O_APPEND, O_CREAT, O_DIRECTORY, O_EXCL, O_NOFOLLOW, O_NONBLOCK, O_RDONLY, O_RDWR } = fs.constants;
const FILE = 'ai-audit.jsonl';
const MAX_AGE = 90 * 86_400_000, MAX_BYTES = 10_000_000, MAX_LINE = 4096;
const refuse = () => { throw new Error('Invalid audit record or destination'); };
const oneOf = list => { const values = list.split(' '); return value => values.includes(value); };
const matches = re => value => typeof value === 'string' && re.test(value);
const count = value => Number.isSafeInteger(value) && value >= 0;
const bool = value => typeof value === 'boolean';
const idSyntax = matches(/^[\w.:/-]{1,64}$/);
const modelId = value => idSyntax(value) && !/^(?:\/|[a-z]:\/)|:\/\//i.test(value) && redactQuestion(value) === value;
const utc = value => matches(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/)(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 19) === value.slice(0, 19);

const descriptors = value => {
  if (!value || typeof value !== 'object' || types.isProxy(value)) refuse();
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) refuse();
  return Object.getOwnPropertyDescriptors(value);
};
const fields = (value, rules, required) => {
  const props = descriptors(value), clean = {};
  for (const key of required) if (!Object.hasOwn(props, key)) refuse();
  for (const key of Reflect.ownKeys(props)) {
    if (!Object.hasOwn(rules, key) || !Object.hasOwn(props[key], 'value') || !props[key].enumerable) refuse();
    clean[key] = rules[key](props[key].value);
  }
  return clean;
};
const checked = (good, value) => good(value) ? value : refuse();
const shape = rules => value => {
  const keys = Object.keys(rules);
  return fields(value, Object.fromEntries(keys.map(key => [key, v => checked(rules[key], v)])), keys);
};
const rules = {
  v: v => v === 1, ts: utc, app: matches(/^\d{1,10}\.\d{1,10}\.\d{1,10}(?:-[\w.-]{1,32})?(?:\+[\w.-]{1,32})?$/),
  event: oneOf('enabled disabled consent send answer proposal accepted rejected refused_stale cancelled error history_dropped send_blocked mcp_call'),
  req: matches(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i), doc: matches(/^[\da-f]{16}$/),
  route: oneOf('api_key local siwc mcp'), provider: oneOf('anthropic openai google xai openrouter meta local'), model: modelId,
  bytes_out: count, bytes_in: count, sha256_out: matches(/^[\da-f]{64}$/i),
  n_sent: count, n_excluded: count, n_unclassified: count, n_overridden: count,
  turns: count, reason: oneOf('provider_changed excluded_changed switch_off selection_narrowed credential_pattern personality_changed oversize stale refusal_limit'),
  error: oneOf('offline dns tls redirect auth rate server timeout toolarge refused cancelled empty malformed invalid stale'),
  tool: oneOf('list_entities get_entity_structure get_relationships get_model_summary lint_report propose_changes unknown'), outcome: oneOf('success refused'),
  http: v => count(v) && v >= 100 && v <= 599, ms: count
};
const required = ['v', 'ts', 'app', 'event'];
const stored = {
  ...Object.fromEntries(Object.entries(rules).map(([key, good]) => [key, value => checked(good, value)])),
  sw: shape({ text: bool, imported_text: bool, literals_masked: v => v === true }),
  changes: shape({ add: count, modify: count, rename: count, delete: count })
};
const reasonEvent = oneOf('history_dropped send_blocked refused_stale mcp_call');
const line = (value, schema) => {
  const row = fields(value, schema, required);
  if (Object.hasOwn(row, 'reason') && !reasonEvent(row.event)) refuse();
  return JSON.stringify(row) + '\n';
};

// Anchor each lookup to the previous directory descriptor. O_NOFOLLOW alone only protects the leaf.
const at = (fd, name) => `/proc/self/fd/${fd}/${name}`;
// Windows (DataGov ruling): the inherited per-user profile ACL stands in for 0600, so prove the path stays in the profile.
// shortcut: components are checked by name, not pinned; only this same user can swap them inside the profile.
function inProfile(userData, action) {
  const full = path.resolve(userData), real = fs.realpathSync.native(full);
  const inside = path.relative(fs.realpathSync.native(os.homedir()), real);
  if ([userData, full, real].some(p => /^[\\/]{2}/.test(p)) ||
    !inside || inside.split(path.sep)[0] === '..' || path.isAbsolute(inside)) refuse();
  let current = path.parse(full).root;
  for (const name of full.slice(current.length).split(path.sep)) {
    current = path.join(current, name);
    if (!fs.lstatSync(current).isDirectory()) refuse(); // lstat reports links and junctions as non-directories.
  }
  return action(path.join(full, FILE));
}

function inDirectory(userData, action) {
  if (process.platform === 'win32') return inProfile(userData, action);
  const flags = O_RDONLY | O_DIRECTORY | O_NOFOLLOW;
  let dir = fs.openSync('/', flags);
  try {
    for (const name of path.resolve(userData).slice(1).split('/')) {
      const next = fs.openSync(at(dir, name), flags);
      fs.closeSync(dir);
      dir = next;
    }
    const info = fs.fstatSync(dir);
    if (info.uid !== process.getuid() || (info.mode & 0o022)) refuse();
    return action(at(dir, FILE));
  } finally { fs.closeSync(dir); }
}

function openLog(file, flags, create) {
  const guarded = O_RDWR | O_NOFOLLOW | O_NONBLOCK | flags;
  const windows = process.platform === 'win32'; // No O_NOFOLLOW, owner or mode there.
  const entry = () => fs.lstatSync(file, { bigint: true });
  let fd;
  try {
    try {
      if (windows && !entry().isFile()) refuse(); // Never open a link.
      fd = fs.openSync(file, guarded);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      if (!create) return;
      fd = fs.openSync(file, guarded | O_CREAT | O_EXCL, 0o600);
      fs.fchmodSync(fd, 0o600); // A restrictive umask must not leave an unusable file.
    }
    const info = fs.fstatSync(fd, { bigint: true });
    if (!info.isFile() || info.nlink !== 1n) refuse();
    if (windows) {
      const named = entry();
      if (!named.isFile() || named.dev !== info.dev || named.ino !== info.ino) refuse();
    } else if (info.uid !== BigInt(process.getuid()) || (info.mode & 0o7777n) !== 0o600n) refuse();
    return fd;
  } catch (e) {
    if (fd !== undefined) fs.closeSync(fd);
    throw e;
  }
}

// Read newest-first in bounded chunks. A line without its terminating LF was never committed.
function retainedLines(fd, length) {
  const cutoff = Date.now() - MAX_AGE, keep = [], block = Buffer.alloc(64 * 1024);
  let cursor = length, suffix = '', hasEnd = false, bytes = 0;
  const keepLine = raw => {
    if (!raw || raw.length > MAX_LINE) return true;
    let clean;
    try {
      const row = JSON.parse(raw);
      clean = line(row, stored);
      if (Date.parse(row.ts) < cutoff) return true;
    } catch { return true; }
    const size = Buffer.byteLength(clean);
    if (bytes + size > MAX_BYTES) return false;
    keep.push(clean);
    bytes += size;
    return true;
  };
  while (cursor) {
    const size = Math.min(block.length, cursor);
    cursor -= size;
    if (fs.readSync(fd, block, 0, size, cursor) !== size) refuse();
    // Validated fields are ASCII. Latin-1 preserves byte positions across chunk boundaries.
    const parts = block.toString('latin1', 0, size).split('\n');
    for (let i = parts.length - 1; i > 0; --i) {
      if (hasEnd && suffix !== null && !keepLine(parts[i] + suffix)) return keep.reverse();
      suffix = '';
      hasEnd = true;
    }
    suffix = suffix !== null && parts[0].length + suffix.length <= MAX_LINE ? parts[0] + suffix : null;
  }
  if (hasEnd) keepLine(suffix);
  return keep.reverse();
}

// One main-process writer. Prune or clear removes staging left by a process crash.
const stagingFile = file => `${file}.prune`;
function removeStaging(file) {
  try { fs.unlinkSync(stagingFile(file)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
}
function replaceLog(file, before, lines, release) {
  const tmp = stagingFile(file);
  const out = fs.openSync(tmp, O_RDWR | O_EXCL | O_CREAT | O_NOFOLLOW, 0o600);
  try {
    try {
      fs.fchmodSync(out, 0o600);
      fs.writeFileSync(out, lines.join(''));
      fs.fsyncSync(out);
    } finally { fs.closeSync(out); }
    const now = fs.lstatSync(file, { bigint: true });
    if (now.ino !== before.ino || now.dev !== before.dev || now.ctimeNs !== before.ctimeNs || now.nlink !== 1n) refuse();
    if (process.platform === 'win32') release(); // Windows cannot rename over an open log.
    fs.renameSync(tmp, file);
  } finally { removeStaging(file); }
}

function createAudit(options) {
  let userData, key;
  try {
    // Linux pins directories and checks mode; Windows checks the profile path. Others fail closed.
    if (!['linux', 'win32'].includes(process.platform) || (process.type && process.type !== 'browser')) refuse();
    const { userData: dir, salt } = options;
    if (typeof dir !== 'string' || !path.isAbsolute(dir) || !Buffer.isBuffer(salt) || salt.length !== 32) refuse();
    userData = dir;
    key = createSecretKey(salt);
  } catch { /* No diagnostics containing inputs escape this boundary. */ }
  // Requests with rows on disk. After Clear, their late rows are dropped so nothing about them returns.
  const live = new Set(), cleared = new Set();
  const run = operation => {
    try {
      if (!key) refuse();
      operation();
      return { ok: true };
    } catch { return { ok: false }; }
  };
  const input = {
    ...stored,
    doc: value => {
      if (typeof value !== 'string' || !path.isAbsolute(value) || value.includes('\0')) refuse();
      return createHmac('sha256', key).update(value).digest('hex').slice(0, 16);
    },
    model: value => typeof value === 'string' ? (modelId(value) ? value : 'other') : refuse()
  };
  const maintain = action => run(() => inDirectory(userData, file => {
    let fd = openLog(file, 0, false);
    const release = () => { if (fd !== undefined) { fs.closeSync(fd); fd = undefined; } };
    try {
      removeStaging(file);
      if (fd !== undefined) action(file, fd, release);
    } finally { release(); }
  }));
  const clear = () => {
    const result = maintain((file, fd) => fs.ftruncateSync(fd, 0));
    if (result.ok) { for (const req of live) cleared.add(req); live.clear(); }
    return result;
  };
  return {
    append: event => run(() => {
      const bytes = Buffer.from(line(event, input));
      const { req, event: kind } = JSON.parse(bytes);
      // A dropped 'send' must not report ok: the caller would send unaudited (DR-29).
      if (cleared.has(req)) { if (kind === 'send') refuse(); return; }
      inDirectory(userData, file => {
        // Windows: an append handle cannot shorten a file, so append through a second one and keep fd for short writes.
        const windows = process.platform === 'win32';
        const fd = openLog(file, windows ? 0 : O_APPEND, true);
        let out = fd;
        try {
          if (windows) {
            out = openLog(file, O_APPEND, false);
            const a = fs.fstatSync(fd, { bigint: true }), b = fs.fstatSync(out, { bigint: true });
            if (a.dev !== b.dev || a.ino !== b.ino) refuse();
          }
          const size = fs.fstatSync(fd).size, last = Buffer.alloc(1);
          if (size && (fs.readSync(fd, last, 0, 1, size - 1) !== 1 || last[0] !== 10)) refuse();
          if (fs.writeSync(out, bytes, 0, bytes.length, null) !== bytes.length) { fs.ftruncateSync(fd, size); refuse(); }
          if (req) live.add(req);
        } finally {
          if (out !== fd && out !== undefined) fs.closeSync(out);
          fs.closeSync(fd);
        }
      });
    }),
    prune: () => maintain((file, fd, release) => {
      const before = fs.fstatSync(fd, { bigint: true });
      if (before.size) replaceLog(file, before, retainedLines(fd, Number(before.size)), release);
    }),
    clear,
    // Native, main-owned confirmation. Deliberately independent of the assistant's on/off switch.
    confirmClear: async (dialog, parent) => {
      try {
        const { response } = await dialog.showMessageBox(parent, {
          type: 'warning', buttons: ['Cancel', 'Clear log'], defaultId: 0, cancelId: 0, noLink: true,
          message: 'Clear the AI log?', detail: 'This permanently removes every entry.'
        });
        return response === 1 ? clear() : { ok: true, cancelled: true };
      } catch { return { ok: false }; }
    }
  };
}

module.exports = { createAudit };
