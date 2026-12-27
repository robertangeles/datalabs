'use strict';
// Verdict logic only (no app, no browser) so it can be unit-tested. Never writes to the baseline directory.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { compare, inspect } = require('./png');
const CONTRACT = require('./contract');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
const isText = v => typeof v === 'string' && !!v.trim();
const isHash = v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v); // type first: a regex would coerce ['ab..']
const ENV_KEYS = ['os', 'arch', 'electron', 'fonts'];

// The one approval record for a profile: <baselines>/<profile>/APPROVED.json, covering every viewport.
// Returns { manifest, set } where set is the hash of its bytes, {} when there is none, { bad } if anything is wrong.
function approval(profile, baseDir, expected, contract) {
  const file = path.join(path.dirname(baseDir), 'APPROVED.json');
  if (fs.existsSync(path.join(baseDir, 'APPROVED.json'))) return { bad: 'per-viewport APPROVED.json: viewports must share one approval record' };
  if (!fs.existsSync(file)) return {};
  try {
    const bytes = fs.readFileSync(file), m = JSON.parse(bytes);
    if (!isObject(m) || !isText(m.reviewer) || m.profile !== profile || !isObject(m.sizes)) throw new Error('malformed');
    if (environmentErrors(m.environment).length) throw new Error('bad environment');
    if (diffList(Object.keys(m.sizes), contract.VIEWPORTS)) throw new Error('does not cover every viewport');
    for (const v of contract.VIEWPORTS) {
      const files = m.sizes[v]?.files;
      if (!isObject(files) || diffList(Object.keys(files), expected) || !Object.values(files).every(isHash)) throw new Error(`${v}: incomplete file list`);
    }
    return { manifest: m, set: sha(bytes) };
  } catch (e) { return { bad: e.message }; }
}

// A shot is evidence only if it is a regular file holding a whole PNG; size 'WxH' also pins its dimensions.
function readShot(file, size) {
  if (!fs.lstatSync(file).isFile()) throw new Error('not a regular file');
  const buf = fs.readFileSync(file), { w, h } = inspect(buf);
  if (size && `${w}x${h}` !== size) throw new Error(`is ${w}x${h}, expected ${size}`);
  return buf;
}

// The render environment a run must record before anything can be approved from it.
function environmentErrors(e) {
  if (!isObject(e)) return ['no render environment recorded'];
  const errors = ['os', 'arch', 'electron'].filter(k => !isText(e[k])).map(k => `environment.${k} is missing`);
  if (!isHash(e.fonts)) errors.push('environment.fonts must be a 64-character hex string');
  const extra = Object.keys(e).filter(k => !ENV_KEYS.includes(k));
  if (extra.length) errors.push(`environment has unexpected keys: ${extra.join(', ')}`);
  return errors;
}

// spec: coverage.json scenarios; ran: { id: { status, detail } } for one size
function coverage(spec, profile, ran) {
  const unexpected = Object.keys(ran).filter(id => !spec.some(s => s.id === id))
    .map(id => ({ id, status: 'FAIL', detail: 'UNEXPECTED: ran but not in the coverage map' }));
  return [...spec.map(s => {
    const want = s[profile], got = ran[s.id];
    if (!['required', 'absent'].includes(want)) return { id: s.id, status: 'FAIL', detail: `coverage map has no entry for profile ${profile}` };
    if (!got) return { id: s.id, status: 'FAIL', detail: 'MISSING: scenario never ran' };
    if (want === 'required' && got.status !== 'PASS') return { id: s.id, status: 'FAIL', detail: got.detail || `required but ${got.status}` };
    if (want === 'absent' && got.status !== 'ABSENT') return { id: s.id, status: 'FAIL', detail: got.detail || 'STALE MAP: declared absent but present' };
    return { id: s.id, status: got.status, detail: got.detail };
  }), ...unexpected];
}

function visual(spec, profile, capDir, baseDir, environment, diffDir, contract = CONTRACT) {
  const expected = spec.filter(s => s[profile] === 'required').flatMap(s => s.shots);
  const size = /^\d+x\d+$/.test(path.basename(capDir)) ? path.basename(capDir) : '';
  const { manifest = null, set = null, bad } = approval(profile, baseDir, expected, contract);
  const shots = [];
  const extra = fs.existsSync(capDir) ? fs.readdirSync(capDir).filter(f => f.endsWith('.png') && !f.startsWith('FAIL-') && !expected.includes(f.slice(0, -4))) : [];
  for (const f of extra) shots.push({ name: f.slice(0, -4), status: 'UNDECLARED' });
  for (const name of expected) {
    const cap = path.join(capDir, `${name}.png`), base = path.join(baseDir, `${name}.png`);
    if (!fs.existsSync(cap)) { shots.push({ name, status: 'NOT_CAPTURED' }); continue; }
    let now, b;
    try { now = readShot(cap, size); } catch (e) { shots.push({ name, status: 'INVALID_CAPTURE', detail: e.message }); continue; }
    const add = (status, more) => shots.push({ name, status, sha: sha(now), ...more });
    if (bad) { add('BASELINE_TAMPERED', { detail: bad }); continue; }
    if (!fs.existsSync(base)) { add('NO_BASELINE'); continue; }
    try { b = readShot(base, size); } catch (e) { add('BASELINE_TAMPERED', { detail: e.message }); continue; }
    if (manifest && manifest.sizes[path.basename(baseDir)]?.files[name] !== sha(b)) { add('BASELINE_TAMPERED'); continue; }
    const r = compare(b, now);
    if (r.diff) { fs.mkdirSync(diffDir, { recursive: true }); fs.writeFileSync(path.join(diffDir, `${name}.png`), r.diff); }
    add(r.pixels ? 'MISMATCH' : 'MATCH', { pixels: r.pixels, ...(r.size && { size: r.size }) });
  }
  const approved = !!manifest;
  const environmentMatches = !approved || ENV_KEYS.every(k => manifest.environment[k] === environment?.[k]);
  return { approved, approvalSet: set, reviewer: manifest?.reviewer ?? null, environmentMatches, shots };
}

// Same list, each entry exactly once. Returns a description of the difference, or ''.
function diffList(got, want) {
  const dup = [...new Set(got.filter((x, i) => got.indexOf(x) !== i))];
  const missing = want.filter(x => !got.includes(x)), extra = got.filter(x => !want.includes(x));
  return [['missing', missing], ['extra', extra], ['duplicate', dup]].filter(([, l]) => l.length).map(([k, l]) => `${k} ${l.join(', ')}`).join('; ');
}

// Every way a run can be incomplete, against the pinned contract. Shared by the gate and approve.js.
function contractErrors(sizes, profile, spec = CONTRACT.spec(profile), contract = CONTRACT.forProfile(profile)) {
  const errors = [], add = (where, d) => { if (d) errors.push(`${where}: ${d}`); };
  if (!contract.PROFILES.includes(profile)) return [`unknown profile ${profile}`];
  const ids = contract.SCENARIOS.map(s => s.id);
  add('coverage map scenarios', diffList(spec.map(s => s.id), ids));
  const want = {};
  for (const c of contract.SCENARIOS) {
    const row = spec.find(s => s.id === c.id);
    if (!row) continue;
    add(`coverage map ${c.id} shots`, diffList(row.shots ?? [], c.shots));
    if (!['required', 'absent'].includes(row[profile])) add(`coverage map ${c.id}`, `no entry for profile ${profile}`);
    if (row[profile] === 'absent' && !c.gated) add(`coverage map ${c.id}`, 'cannot be declared absent');
    want[c.id] = row[profile] === 'absent' ? 'ABSENT' : 'PASS';
  }
  if (!Array.isArray(sizes)) return [...errors, 'no viewport results'];
  add('viewports', diffList(sizes.map(s => s?.size), contract.VIEWPORTS));
  // Approved evidence only counts when every viewport was judged against the same approval record.
  if (sizes.some(s => s?.visual?.approved === true)) {
    const sets = sizes.map(s => (s?.visual?.approved === true ? s.visual.approvalSet : undefined));
    if (!isHash(sets[0]) || new Set(sets).size !== 1) add('approval', 'viewports were not judged against one approval set (partial or mixed)');
  }
  const shots = contract.SCENARIOS.filter(c => want[c.id] === 'PASS').flatMap(c => c.shots);
  for (const s of sizes) {
    if (!Array.isArray(s?.coverage) || !Array.isArray(s?.visual?.shots)) { add(s?.size, 'incomplete results'); continue; }
    for (const k of ['approved', 'environmentMatches']) if (typeof s.visual[k] !== 'boolean') add(`${s.size} ${k}`, 'must be true or false');
    add(`${s.size} scenarios`, diffList(s.coverage.map(c => c?.id), ids));
    for (const c of s.coverage) if (want[c?.id] && c.status !== want[c.id]) add(`${s.size} ${c.id}`, `expected ${want[c.id]}, got ${c.status}`);
    add(`${s.size} shots`, diffList(s.visual.shots.map(x => x?.name), shots));
    for (const x of s.visual.shots) if (!['MATCH', 'MISMATCH', 'NO_BASELINE', 'BASELINE_TAMPERED'].includes(x?.status)) add(`${s.size} shot ${x?.name}`, `status ${x?.status}`);
  }
  return errors;
}

// 1 failure · 4 clean but no reviewed baseline · 3 approved and clean, declared coverage gaps · 0 full coverage, approved, clean
function exitCode(sizes, profile, spec, contract) {
  if (contractErrors(sizes, profile, spec, contract).length) return 1;
  const scen = sizes.flatMap(s => s.coverage), shots = sizes.flatMap(s => s.visual.shots);
  if (shots.some(s => ['MISMATCH', 'BASELINE_TAMPERED'].includes(s.status))) return 1;
  if (sizes.some(s => !s.visual.environmentMatches || (s.visual.approved && s.visual.shots.some(x => x.status === 'NO_BASELINE')))) return 1;
  if (sizes.some(s => !s.visual.approved)) return 4;
  return scen.some(s => s.status === 'ABSENT') ? 3 : 0;
}
const VERDICTS = { 0: 'PASS', 1: 'FAIL', 3: 'PARTIAL (declared coverage gaps)', 4: 'UNAPPROVED BASELINES (not a pass)' };
module.exports = { coverage, visual, contractErrors, exitCode, sha, readShot, environmentErrors, VERDICTS };
