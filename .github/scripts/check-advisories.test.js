// run: node .github/scripts/check-advisories.test.js   No network: a saved copy of mysql2's repository advisories (fixtures/).
'use strict';
const assert = require('assert');
const { compare, inRange, readExceptions, evaluate } = require('./check-advisories.js');
const MYSQL2 = require('./fixtures/mysql2-advisories.json'); // GET /repos/sidorares/node-mysql2/security-advisories, saved 2026-12-18

(async () => {
  // versions and ranges
  assert.strictEqual(compare('3.24.6', '3.25.0'), -1);
  assert.strictEqual(compare('3.27.0', '3.26.5'), 1);
  assert.strictEqual(compare('1.0.0-alpha.4', '1.0.0'), -1);
  assert.strictEqual(compare('0.1.0-alpha.4', '0.1.0-alpha.10'), -1);
  assert.ok(inRange('3.24.6', '<= 3.24.6'));
  assert.ok(!inRange('3.25.0', '<= 3.24.6'));
  assert.ok(inRange('3.23.0', '>= 3.22.0, < 3.26.0'));
  assert.ok(!inRange('3.21.9', '>= 3.22.0, < 3.26.0'));
  assert.ok(inRange('20.4.1', '>= 2.1.0, < 20.6.0'));
  assert.throws(() => inRange('3.24.6', ''), /no vulnerable version range/);
  assert.throws(() => inRange('3.24.6', '~3.24'), /cannot read range/);

  const src = { mysql2: { repo: 'sidorares/node-mysql2' } };
  const meta = () => 'git+https://github.com/sidorares/node-mysql2.git';
  const run = (version, extra = {}) => evaluate({ deps: [{ name: 'mysql2', version }], sources: src, advisoriesFor: async () => MYSQL2, repositoryOf: meta, exceptions: new Map(), ...extra });

  // the case this check exists for: 3.24.6 fails, 3.27.0 passes
  const bad = await run('3.24.6');
  assert.strictEqual(bad.ok, false);
  const ids = bad.problems.join('\n');
  for (const id of ['GHSA-jxvc-9hcf-fw42', 'GHSA-f763-mv98-7rv9', 'GHSA-mxg9-wm8p-75g7']) assert.ok(ids.includes(id), `3.24.6 reports ${id}`);
  assert.ok(/critical GHSA-jxvc-9hcf-fw42/.test(ids));
  const good = await run('3.27.0');
  assert.deepStrictEqual(good.problems, []);
  assert.strictEqual(good.ok, true);
  assert.strictEqual(good.rows[0].count, MYSQL2.length);

  // medium-only matches are listed but do not fail (3.26.4: only GHSA-c6cg-h79r-5wjp, medium, <= 3.26.4)
  const med = await run('3.26.4');
  assert.strictEqual(med.ok, true);
  assert.deepStrictEqual(med.rows[0].hits.map(h => h.id), ['GHSA-c6cg-h79r-5wjp']);

  // fail closed: a lookup error, a dependency with no source entry, a metadata mismatch
  const err = await run('3.27.0', { advisoriesFor: async () => { throw new Error('HTTP 403 (rate limited)'); } });
  assert.strictEqual(err.ok, false);
  assert.ok(/lookup .* failed: HTTP 403/.test(err.problems[0]));
  const missing = await evaluate({ deps: [{ name: 'newdep', version: '1.0.0' }], sources: src, advisoriesFor: async () => [], repositoryOf: meta, exceptions: new Map() });
  assert.strictEqual(missing.ok, false);
  assert.ok(/not in .github\/advisory-sources.json/.test(missing.problems[0]));
  const steered = await run('3.27.0', { repositoryOf: () => 'git+https://github.com/attacker/empty.git' }); // a package pointing its metadata at a repo with no advisories
  assert.strictEqual(steered.ok, false);
  assert.ok(/attacker\/empty/.test(steered.problems[0]));
  assert.strictEqual(steered.rows[0].count, MYSQL2.length, 'advisories still come from the committed source, not the metadata');
  const explicit = await evaluate({ deps: [{ name: 'x', version: '1.0.0' }], sources: { x: { repo: null, reason: 'no GitHub repository' } }, advisoriesFor: async () => { throw new Error('not called'); }, repositoryOf: () => undefined, exceptions: new Map() });
  assert.strictEqual(explicit.ok, true);
  assert.ok(/not checked: no GitHub repository/.test(explicit.rows[0].status));

  // ranges written with spaces instead of commas still read; nonsense does not
  assert.ok(inRange('3.23.0', '>= 3.22.0 < 3.26.0'));
  // unsupported syntax fails for every version, never only for some (an `every` short-circuit must not skip it)
  for (const v of ['0.5.0', '1.5.0', '3.0.0', '9.9.9']) {
    for (const r of ['< 1.0.0 || >= 2.0.0', '>= 3.22.0 || < 1.0.0', '^3.0.0', '~3.24', '3.x', '>= 1.0.0, *', '< 1.0.0, garbage']) {
      assert.throws(() => inRange(v, r), /cannot read range/, `${v} in "${r}"`);
    }
  }
  assert.ok(inRange('2.0.0', '>=1.0.0,<3.0.0'), 'no spaces');

  // minimum count: a list that shrinks below the recorded count fails, with the withdrawn-advisory hint
  const shrunk = await run('3.27.0', { sources: { mysql2: { repo: 'sidorares/node-mysql2', minAdvisories: MYSQL2.length } }, advisoriesFor: async () => MYSQL2.slice(1) });
  assert.strictEqual(shrunk.ok, false);
  assert.ok(/returned 12 .* fewer than the 13 .* lower "minAdvisories"/.test(shrunk.problems[0]));
  const hidden = await run('3.27.0', { sources: { mysql2: { repo: 'sidorares/node-mysql2', minAdvisories: 13 } }, advisoriesFor: async () => [] });
  assert.strictEqual(hidden.ok, false, 'an empty 200 from a source that had advisories fails');
  const same = await run('3.27.0', { sources: { mysql2: { repo: 'sidorares/node-mysql2', minAdvisories: 13 } } });
  assert.strictEqual(same.ok, true);

  // no declared repository: its own message, not the tampering one; repositoryUnchecked accepts it after review
  const nodecl = await run('3.27.0', { repositoryOf: () => undefined });
  assert.ok(/declares no repository/.test(nodecl.problems[0]) && !/check which is right/.test(nodecl.problems[0]));
  const unchecked = await run('3.27.0', { repositoryOf: () => 'git+https://github.com/elsewhere/x.git', sources: { mysql2: { repo: 'sidorares/node-mysql2', repositoryUnchecked: true } } });
  assert.strictEqual(unchecked.ok, true);
  const uncheckedNone = await run('3.27.0', { repositoryOf: () => undefined, sources: { mysql2: { repo: 'sidorares/node-mysql2', repositoryUnchecked: true } } });
  assert.deepStrictEqual(uncheckedNone.problems, [], 'a confirmed source is accepted when the package declares no repository');

  // a range or severity it cannot read is a failure, not a skip
  const odd = await run('3.27.0', { advisoriesFor: async () => [{ ghsa_id: 'GHSA-aaaa-bbbb-cccc', severity: 'high', vulnerabilities: [{ package: { ecosystem: 'npm', name: 'mysql2' }, vulnerable_version_range: '^3.0.0' }] }] });
  assert.strictEqual(odd.ok, false);

  // exceptions: a current one accepts, an expired one does not, and one for another package does not
  const md = `# Security exceptions\n\n## Accepted repository advisories\n\n| Advisory | Package | Reason | Review by |\n|---|---|---|---|\n| GHSA-jxvc-9hcf-fw42 | mysql2 | test | 2099-01-01 |\n| GHSA-f763-mv98-7rv9 | mysql2 | test | 2000-01-01 |\n| GHSA-mxg9-wm8p-75g7 | pg | test | 2099-01-01 |\n\n## Next section\n| GHSA-g674-6p6p-289q | mysql2 | outside the section | 2099-01-01 |\n`;
  const ex = readExceptions(md, '2026-12-18');
  assert.deepStrictEqual([...ex.keys()], ['GHSA-jxvc-9hcf-fw42', 'GHSA-f763-mv98-7rv9', 'GHSA-mxg9-wm8p-75g7']);
  const withEx = await run('3.24.6', { exceptions: ex });
  const p = withEx.problems.join('\n');
  assert.ok(!p.includes('GHSA-jxvc-9hcf-fw42'), 'current exception accepted');
  assert.ok(/GHSA-f763-mv98-7rv9.*exception expired 2000-01-01/.test(p), 'expired exception does not apply');
  assert.ok(p.includes('GHSA-mxg9-wm8p-75g7'), 'an exception for another package does not apply');
  assert.ok(p.includes('GHSA-g674-6p6p-289q'), 'rows outside the section are not exceptions');
  assert.throws(() => readExceptions('## Accepted repository advisories\n| GHSA-jxvc-9hcf-fw42 | mysql2 | r | soon |\n', '2026-12-18'), /not YYYY-MM-DD/);

  console.log('advisory check tests passed');
})().catch(e => { console.error(e); process.exit(1); });
