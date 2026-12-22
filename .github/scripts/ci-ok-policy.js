'use strict';
const groups = [
  [439136932, 'build', ['lint', 'package (ubuntu-latest)', 'build (ubuntu-latest)', 'build (windows-latest)', ...[1,2,3,4].map(n => `e2e (shard ${n}/4)`)]],
  [458975155, 'security', ['audit', 'gitleaks', 'semgrep']],
];
const positive = n => Number.isSafeInteger(n) && n > 0;
const sha = s => typeof s === 'string' && /^[a-f0-9]{40}$/.test(s);
function list(data, key) {
  if (!data || !Number.isSafeInteger(data.total_count) || data.total_count < 0 || data.total_count > 100 || !Array.isArray(data[key]) || data[key].length !== data.total_count) return null;
  return data[key];
}
async function evaluate({ read, pr, trustedSha }) {
  const out = Object.fromEntries([...groups.flatMap(g => g[2]), 'qa-pass'].map(n => [n, 'Invalid pull request or trusted commit']));
  if (!positive(pr?.number) || pr?.base?.ref !== 'main' || !positive(pr?.base?.repo?.id) || !positive(pr?.head?.repo?.id) || !sha(pr?.head?.sha) || typeof pr?.head?.ref !== 'string' || !pr.head.ref || !sha(trustedSha)) return out;
  async function workflow([id, name, checks]) {
    const fail = message => checks.forEach(n => { out[n] = message; });
    try {
      const runs = list(await read(`/actions/workflows/${id}/runs`, { event: 'pull_request', head_sha: pr.head.sha, per_page: 100 }), 'workflow_runs');
      if (!runs) return fail('Malformed or incomplete workflow run list');
      // Exclude only runs explicitly attributed to other PRs; absent attribution is not a fallback license.
      const candidates = runs.filter(r => !(Array.isArray(r?.pull_requests) && r.pull_requests.length && r.pull_requests.every(p => positive(p?.number) && p.number !== pr.number)));
      if (!candidates.length) return fail('No associated workflow run');
      if (candidates.some(r => !positive(r?.id) || !positive(r?.run_number) || !positive(r?.run_attempt))) return fail('Invalid workflow run identifiers');
      candidates.sort((a,b) => b.run_number - a.run_number);
      const r = candidates[0], path = `.github/workflows/${name}.yml`;
      if (candidates[1]?.run_number === r.run_number) return fail('Ambiguous newest workflow run');
      if (r.repository?.id !== pr.base.repo.id || r.head_repository?.id !== pr.head.repo.id || r.head_branch !== pr.head.ref || r.head_sha !== pr.head.sha || r.event !== 'pull_request' || r.workflow_id !== id || r.path !== path) return fail('Workflow run identity mismatch');
      const bindings = Array.isArray(r.pull_requests) ? r.pull_requests.filter(p => p?.number === pr.number) : [];
      if (bindings.length !== 1) return fail('Missing or ambiguous pull request association');
      const p = bindings[0];
      if (p.base?.ref !== 'main' || p.base?.repo?.id !== pr.base.repo.id || p.head?.sha !== pr.head.sha || p.head?.repo?.id !== pr.head.repo.id || !sha(p.base?.sha)) return fail('Pull request association mismatch');
      const blobs = await Promise.all([trustedSha, pr.head.sha, p.base.sha].map(ref => read(`/contents/${path}`, { ref })));
      if (blobs.some(b => b?.type !== 'file' || !sha(b.sha))) return fail('Missing or invalid workflow blob');
      if (blobs.some(b => b.sha !== blobs[0].sha)) return fail('Workflow blob differs from trusted workflow');
      const jobs = list(await read(`/actions/runs/${r.id}/attempts/${r.run_attempt}/jobs`, { per_page: 100 }), 'jobs');
      if (!jobs || jobs.some(j => !j || typeof j.name !== 'string')) return fail('Malformed or incomplete job list');
      for (const n of checks) {
        const matches = jobs.filter(j => j.name === n), j = matches[0];
        out[n] = matches.length === 0 ? 'Required job missing'
          : matches.length !== 1 ? 'Duplicate required job'
          : j.head_sha !== pr.head.sha || j.run_attempt !== r.run_attempt || j.run_id !== r.id ? 'Job run or head mismatch'
          : j.status !== 'completed' ? 'Job not completed'
          : j.conclusion === 'skipped' ? 'Job was skipped'
          : j.conclusion === 'failure' ? 'Job failed'
          : j.conclusion === 'cancelled' ? 'Job was cancelled'
          : j.conclusion !== 'success' ? 'Job did not succeed'
          : r.status !== 'completed' ? 'Workflow run not completed'
          : !['success', 'failure'].includes(r.conclusion) ? 'Workflow run cancelled or unsupported conclusion'
          : 'success';
      }
    } catch { fail('Workflow evidence unavailable'); }
  }
  async function qa() {
    try {
      for (let page = 1; page <= 20; page++) {
        const statuses = await read(`/commits/${pr.head.sha}/statuses`, { per_page: 100, page });
        if (!Array.isArray(statuses) || statuses.length > 100) return 'Malformed QA status response';
        for (const s of statuses) {
          if (!s || typeof s.context !== 'string') return 'Malformed QA status entry';
          if (s.context.toLowerCase() !== 'qa-pass') continue;
          if (s.context !== 'qa-pass') return 'QA context is not canonical';
          if (s.creator?.id !== 31173202 || s.creator?.login !== 'robertangeles') return 'QA approval actor mismatch';
          return s.state === 'success' ? 'success' : 'Latest QA status is not success';
        }
        if (!statuses.length) return 'QA approval missing';
      }
      return 'QA status pagination limit exceeded';
    } catch { return 'QA status evidence unavailable'; }
  }
  await Promise.all([...groups.map(workflow), qa().then(result => { out['qa-pass'] = result; })]);
  return out;
}
module.exports = { evaluate };
