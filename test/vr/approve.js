'use strict';
// Human/reviewer step, never called by run.js or CI:
//   node approve.js --reviewer <name> --results <out>/results-<profile>.json --baselines <dir>
// Look at every PNG under <out>/captures/<profile>/ BEFORE running this.
// Accepts only a clean, unapproved run (exit 4). Everything is validated first; <dir>/<profile> is then swapped as a whole.
// Interrupted (killed) runs: see "Recovery" in README.md.
const fs = require('node:fs'), path = require('node:path');
const gate = require('./gate');

const refuse = errors => { console.error(`refusing to approve:\n  ${[].concat(errors).slice(0, 20).join('\n  ')}`); process.exit(2); };
const args = {}, argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) {
  const k = argv[i], v = argv[i + 1];
  if (!['--reviewer', '--results', '--baselines'].includes(k) || k in args) refuse(`unexpected or repeated argument ${k}`);
  if (!v?.trim() || v.startsWith('-')) refuse(`${k} needs a value`);
  args[k] = v;
}
const reviewer = args['--reviewer']?.trim(), resultsFile = args['--results'], baselines = args['--baselines'];
if (!reviewer || !resultsFile || !baselines) refuse('need --reviewer, --results, --baselines');
if (process.env.CI) refuse('never approve baselines in CI');

let r, raw;
try { raw = fs.readFileSync(resultsFile); r = JSON.parse(raw); } catch (e) { refuse(`cannot read results: ${e.message}`); }
if (!r || typeof r !== 'object') refuse('results are not an object');

const errors = gate.environmentErrors(r.environment);
if (r.seededDefect !== false) errors.push('seededDefect must be recorded as false');
if (r.exit !== 4 || r.verdict !== gate.VERDICTS[4]) errors.push(`only a clean unapproved run (exit 4) can be approved, got exit ${r.exit} ${r.verdict}`);
errors.push(...gate.contractErrors(r.sizes, r.profile));
if (errors.length) refuse(errors);
if (gate.exitCode(r.sizes, r.profile) !== 4) refuse('the recorded scenarios and shots do not add up to exit 4');

// Read each capture once: the bytes that pass these checks are the bytes written.
const sets = r.sizes.map(s => {
  if (s.visual.approved !== false) errors.push(`${s.size}: run was compared against approved baselines`);
  const dir = path.join(path.dirname(resultsFile), 'captures', r.profile, s.size), images = {};
  const names = s.visual.shots.map(x => x.name);
  try {
    for (const f of fs.readdirSync(dir)) if (f.endsWith('.png') && !names.includes(f.slice(0, -4))) errors.push(`${s.size}: undeclared capture ${f}`);
  } catch (e) { errors.push(`${s.size}: ${e.message}`); }
  for (const x of s.visual.shots) {
    if (x.status !== 'NO_BASELINE') errors.push(`${s.size} ${x.name}: status ${x.status}`);
    try {
      images[x.name] = gate.readShot(path.join(dir, `${x.name}.png`), s.size);
      if (gate.sha(images[x.name]) !== x.sha) errors.push(`${s.size} ${x.name}: capture changed since the run`);
    } catch (e) { errors.push(`${s.size} ${x.name}: ${e.message}`); }
  }
  return { size: s.size, images };
});
const live = path.join(baselines, r.profile);
const current = fs.lstatSync(live, { throwIfNoEntry: false });
if (current && !current.isDirectory()) errors.push(`${live} is not a directory`);
if (errors.length) refuse(errors);

fs.mkdirSync(baselines, { recursive: true });
const stage = fs.mkdtempSync(path.join(baselines, '.stage-')), old = `${stage}-previous`;
try {
  const record = {};
  for (const { size, images } of sets) {
    const to = path.join(stage, size), files = {};
    fs.mkdirSync(to);
    for (const [name, buf] of Object.entries(images)) { fs.writeFileSync(path.join(to, `${name}.png`), buf); files[name] = gate.sha(buf); }
    record[size] = { files };
  }
  // Written last: one record binds every viewport of this approval.
  fs.writeFileSync(path.join(stage, 'APPROVED.json'), JSON.stringify({ profile: r.profile, reviewer, date: new Date().toISOString(), environment: r.environment, results: gate.sha(raw), sizes: record }, null, 1));
  if (current) fs.renameSync(live, old);
  try { fs.renameSync(stage, live); } catch (e) { if (current) fs.renameSync(old, live); throw e; }
} finally { fs.rmSync(stage, { recursive: true, force: true }); }
// The new set is already live and complete here: a cleanup failure is a warning, not a refusal.
try { fs.rmSync(old, { recursive: true, force: true }); } catch (e) { console.error(`warning: approved, but delete the old set by hand: ${old} (${e.message})`); }
for (const { size, images } of sets) console.log('approved', r.profile, size, Object.keys(images).length, 'by', reviewer);
