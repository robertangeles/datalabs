#!/usr/bin/env node
// Repository advisories for the runtime dependencies (the ones that ship in the app).
//
// Why: a package's own GitHub repository can publish security advisories that never reach the global advisory database
// that `npm audit` and osv-scanner read (mysql2 3.24.6 had 1 critical and 5 high there while `npm audit` said 0).
//
// Fail closed. The job fails when:
//   - an advisory at or above FAIL_AT matches the version in package-lock.json and has no current exception
//   - a runtime dependency has no entry in advisory-sources.json (nobody decided where its advisories live)
//   - a lookup fails for any reason (network, rate limit, bad JSON, a range this script cannot read)
// It never passes because it could not look.
//
// Where advisories are read from is decided here, in .github/advisory-sources.json (reviewed in a PR), never from a
// dependency's own `repository` field: a package could point that at a repository with no advisories. The `repository`
// field is only compared with the committed entry, and a difference fails the job until a person looks at it.
//
// Usage: node .github/scripts/check-advisories.js   (GITHUB_TOKEN or GH_TOKEN for the API; GITHUB_STEP_SUMMARY if set)
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const SEVERITY = { low: 1, medium: 2, moderate: 2, high: 3, critical: 4 };
const FAIL_AT = SEVERITY.high;

// ---- versions and ranges (GitHub's range syntax: comparators joined by ", ", e.g. ">= 3.22.0, < 3.26.0") ----
function parseVersion(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(v).trim());
  if (!m) throw new Error(`cannot read version "${v}"`);
  return { n: [+m[1], +m[2], +m[3]], pre: m[4] ? m[4].split('.') : [] };
}
function compare(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  for (let i = 0; i < 3; i++) if (x.n[i] !== y.n[i]) return x.n[i] < y.n[i] ? -1 : 1;
  if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1; // 1.0.0-alpha < 1.0.0
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i], q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    const pn = /^\d+$/.test(p), qn = /^\d+$/.test(q);
    if (pn && qn) return +p < +q ? -1 : 1;
    if (pn !== qn) return pn ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return 0;
}
function inRange(version, range) {
  if (typeof range !== 'string' || !range.trim()) throw new Error('advisory has no vulnerable version range');
  // Read and check every comparator before testing any of them, so an unsupported part (`||`, `^`, `~`, `x`) always
  // fails, whatever the version: evaluating as we go would let a short-circuit skip it.
  const parts = range.split(/\s*,\s*|\s+(?=[<>=])/).filter(Boolean).map(part => {
    const m = /^(<=|>=|<|>|=)?\s*(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)$/.exec(part.trim());
    if (!m) throw new Error(`cannot read range "${range}"`);
    parseVersion(m[2]);
    return [m[1] || '=', m[2]];
  });
  if (!parts.length) throw new Error(`cannot read range "${range}"`);
  return parts.every(([op, v]) => {
    const c = compare(version, v);
    switch (op) {
      case '<': return c < 0;
      case '<=': return c <= 0;
      case '>': return c > 0;
      case '>=': return c >= 0;
      default: return c === 0;
    }
  });
}

// ---- exceptions: the "Accepted repository advisories" table in docs/SECURITY-EXCEPTIONS.md ----
// | GHSA-xxxx-xxxx-xxxx | package | reason | YYYY-MM-DD (review by) |   An exception past its review date no longer applies.
function readExceptions(markdown, today) {
  const out = new Map();
  const at = markdown.indexOf('## Accepted repository advisories');
  if (at < 0) return out;
  const section = markdown.slice(at).split(/\n## /)[0];
  for (const line of section.split('\n')) {
    const cells = line.split('|').map(s => s.trim());
    if (cells.length < 6 || !/^GHSA(-[0-9a-z]{4}){3}$/.test(cells[1])) continue;
    const review = cells[4];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(review)) throw new Error(`exception ${cells[1]}: review date "${review}" is not YYYY-MM-DD`);
    out.set(cells[1], { pkg: cells[2], reason: cells[3], review, expired: review < today });
  }
  return out;
}

// ---- the decision, separated from the network so the test can drive it ----
// deps: [{ name, version }]; sources: { name: { repo } | { repo: null, reason } }; advisoriesFor(repo) -> array
// repositoryOf(name) -> the `repository` URL of the installed package, or undefined
async function evaluate({ deps, sources, advisoriesFor, repositoryOf, exceptions }) {
  const rows = [], problems = [];
  for (const { name, version } of deps) {
    const src = Object.prototype.hasOwnProperty.call(sources, name) ? sources[name] : undefined;
    if (!src) { problems.push(`${name}: not in .github/advisory-sources.json, so not checked`); rows.push({ name, version, status: 'NOT CHECKED (no source entry)' }); continue; }
    if (src.repo === null) { rows.push({ name, version, status: `not checked: ${src.reason || 'no advisory source'}` }); continue; }
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(src.repo)) { problems.push(`${name}: source "${src.repo}" is not owner/repo`); rows.push({ name, version, status: 'NOT CHECKED (bad source)' }); continue; }
    const declared = repositoryOf(name);
    const declaredRepo = declared && (/github\.com[/:]([^/]+\/[^/#]+?)(?:\.git)?(?:[/#].*)?$/i.exec(declared) || [])[1];
    if (!declared && !src.repositoryUnchecked) problems.push(`${name}: the installed package declares no repository, so advisory-sources.json (${src.repo}) cannot be cross-checked; confirm the source and set "repositoryUnchecked": true on its entry`);
    else if (!src.repositoryUnchecked && (!declaredRepo || declaredRepo.toLowerCase() !== src.repo.toLowerCase())) {
      problems.push(`${name}: its package metadata names "${declared}" but advisory-sources.json says ${src.repo}; check which is right before trusting either`);
    }
    let list;
    try { list = await advisoriesFor(src.repo); } catch (e) {
      problems.push(`${name}: advisory lookup for ${src.repo} failed: ${e.message}`);
      rows.push({ name, version, status: 'NOT CHECKED (lookup failed)' }); continue;
    }
    const min = Number.isInteger(src.minAdvisories) ? src.minAdvisories : 0;
    if (list.length < min) problems.push(`${name}: ${src.repo} returned ${list.length} published advisories, fewer than the ${min} recorded in advisory-sources.json. Either the list is hidden from this token (check access) or the project withdrew an advisory; if withdrawn, lower "minAdvisories" for ${name} to ${list.length} in a PR`);
    const hits = [];
    for (const a of list) {
      for (const v of a.vulnerabilities || []) {
        if (!v.package || v.package.ecosystem !== 'npm' || v.package.name !== name) continue;
        let hit;
        try { hit = inRange(version, v.vulnerable_version_range); } catch (e) { problems.push(`${name} ${a.ghsa_id}: ${e.message}`); continue; }
        if (!hit) continue;
        const sev = SEVERITY[String(a.severity).toLowerCase()];
        if (!sev) { problems.push(`${name} ${a.ghsa_id}: unknown severity "${a.severity}"`); continue; }
        const ex = exceptions.get(a.ghsa_id);
        const accepted = ex && !ex.expired && ex.pkg === name;
        hits.push({ id: a.ghsa_id, severity: a.severity, patched: v.patched_versions || 'none listed', summary: a.summary, accepted, expired: ex && ex.expired });
        if (sev >= FAIL_AT && !accepted) problems.push(`${name}@${version}: ${a.severity} ${a.ghsa_id} (${v.vulnerable_version_range}; fixed in ${v.patched_versions || 'no release'}) ${a.summary}${ex && ex.expired ? ` [exception expired ${ex.review}]` : ''}`);
      }
    }
    rows.push({ name, version, repo: src.repo, count: list.length, hits, status: `checked (${list.length} advisories in ${src.repo})` });
  }
  return { rows, problems, ok: problems.length === 0 };
}

// one retry for a network error or a 5xx; every request gives up after 20 s
async function fetchRetry(url, opts) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(20000) });
      if (res.status >= 500 && attempt < 2) continue;
      return res;
    } catch (e) {
      if (attempt >= 2) throw new Error(`request failed: ${e.name === 'TimeoutError' ? 'timed out after 20 s' : e.message}`);
    }
  }
}

// ---- GitHub API (paged; any non-200 is a failure, not an empty list) ----
async function fetchAdvisories(repo, token) {
  const all = [];
  let url = `https://api.github.com/repos/${repo}/security-advisories?state=published&per_page=100`;
  for (let page = 0; url; page++) {
    if (page > 20) throw new Error('more than 20 pages');
    const res = await fetchRetry(url, { headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'datalabs-advisory-check', ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
    if (res.status !== 200) throw new Error(`HTTP ${res.status}${res.headers.get('x-ratelimit-remaining') === '0' ? ' (rate limited)' : ''}`);
    const body = await res.json();
    if (!Array.isArray(body)) throw new Error('response is not a list');
    all.push(...body);
    const next = /<([^>]+)>;\s*rel="next"/.exec(res.headers.get('link') || '');
    url = next ? next[1] : null;
  }
  return all;
}

function report({ rows, problems }) {
  const lines = ['### Repository advisories for runtime dependencies', '', '| Dependency | Version | Coverage | Matching advisories |', '|---|---|---|---|'];
  for (const r of rows) {
    const hits = (r.hits || []).map(h => `${h.severity} ${h.id}${h.accepted ? ' (accepted)' : ''}${h.expired ? ' (exception expired)' : ''}`).join('<br>') || '-';
    lines.push(`| ${r.name} | ${r.version} | ${r.status} | ${hits} |`);
  }
  lines.push('', problems.length ? `**FAIL** (${problems.length}):` : '**PASS**: every runtime dependency was checked, nothing high or critical matches.');
  for (const p of problems) lines.push(`- ${p}`);
  return lines.join('\n');
}

async function main() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  const sources = JSON.parse(fs.readFileSync(path.join(ROOT, '.github', 'advisory-sources.json'), 'utf8')).sources;
  const exPath = path.join(ROOT, 'docs', 'SECURITY-EXCEPTIONS.md');
  const exceptions = readExceptions(fs.existsSync(exPath) ? fs.readFileSync(exPath, 'utf8') : '', new Date().toISOString().slice(0, 10));
  const deps = Object.keys(pkg.dependencies || {}).sort().map(name => {
    const entry = lock.packages && lock.packages[`node_modules/${name}`];
    if (!entry || !entry.version) throw new Error(`${name} is not in package-lock.json`);
    return { name, version: entry.version };
  });
  const repositoryOf = name => {
    const r = (lock.packages[`node_modules/${name}`] || {}).repository; // the lockfile does not keep it; read the installed package if present
    if (r) return typeof r === 'string' ? r : r.url;
    try { const p = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', name, 'package.json'), 'utf8')); return typeof p.repository === 'string' ? p.repository : p.repository && p.repository.url; } catch { return undefined; }
  };
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const result = await evaluate({ deps, sources, advisoriesFor: repo => fetchAdvisories(repo, token), repositoryOf, exceptions });
  const text = report(result);
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n');
  process.exit(result.ok ? 0 : 1);
}

module.exports = { parseVersion, compare, inRange, readExceptions, evaluate, report };
if (require.main === module) main().catch(e => { console.error(`advisory check could not run: ${e.message}`); process.exit(2); });
