const { execFileSync } = require('node:child_process');

const repo = 'robertangeles/datalabs';
const shaPattern = /^[a-f0-9]{40}$/;
const jobLink = /^https:\/\/github\.com\/robertangeles\/datalabs\/actions\/runs\/([1-9]\d*)\/job\/([1-9]\d*)$/;

function checkoutSha(log) {
  const lines = log.split(/\r?\n/);
  const commits = lines.flatMap((line, i) => line.endsWith('[command]/usr/bin/git log -1 --format=%H')
    ? [lines[i + 1]?.split(' ').at(-1)] : []);
  if (commits.length !== 1 || !shaPattern.test(commits[0])) {
    throw new Error('UNVERIFIED: no unambiguous checkout SHA in job log');
  }
  return commits[0];
}

function requireCurrent(main, head, integration, parents) {
  if (parents.length !== 2 || parents[1] !== head || !shaPattern.test(parents[0])) {
    throw new Error(`UNVERIFIED: checkout ${integration} is not an integration of PR head ${head}`);
  }
  if (parents[0] !== main) {
    throw new Error(`STALE: checkout ${integration} tested main ${parents[0]}, now ${main}`);
  }
}

function gh(...args) {
  try {
    return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 });
  } catch (error) {
    throw new Error(`UNVERIFIED: gh ${args.slice(0, 2).join(' ')} failed (${error.code || error.status})`);
  }
}

function api(path) {
  return JSON.parse(gh('api', '--method', 'GET', `repos/${repo}/${path}`));
}

function checkHandoff(number) {
  const readHead = () => {
    const pr = api(`pulls/${number}`);
    if (pr.state !== 'open' || pr.base.ref !== 'main' || !shaPattern.test(pr.head.sha)) {
      throw new Error('UNVERIFIED: expected an open PR targeting main');
    }
    return pr.head.sha;
  };
  const readMain = () => api('git/ref/heads/main').object.sha;
  const readChecks = () => JSON.parse(gh('pr', 'checks', number, '-R', repo, '--json', 'name,bucket,link'));
  const head = readHead();
  const main = readMain();
  const checks = readChecks();
  if (!checks.length || checks.some(check => check.bucket !== 'pass')) {
    throw new Error('UNVERIFIED: PR checks are absent or not all green');
  }

  const runs = new Set();
  const integrations = new Map();
  // Each workflow's default checkout uses the event's synthetic merge commit.
  for (const [name, workflow] of [['lint', 'build'], ['gitleaks', 'security']]) {
    const anchors = checks.filter(check => check.name === name);
    const match = anchors.length === 1 && jobLink.exec(anchors[0].link);
    if (!match) throw new Error(`UNVERIFIED: missing unique ${name} Actions job`);
    const [, runId, jobId] = match;
    const run = api(`actions/runs/${runId}`);
    if (run.path !== `.github/workflows/${workflow}.yml` || run.event !== 'pull_request' ||
        run.head_sha !== head || run.conclusion !== 'success') {
      throw new Error(`UNVERIFIED: ${workflow} is not successful PR CI for ${head}`);
    }
    runs.add(runId);
    const integration = checkoutSha(gh('run', 'view', '-R', repo, '--job', jobId, '--log'));
    if (!integrations.has(integration)) {
      integrations.set(integration, api(`git/commits/${integration}`).parents.map(parent => parent.sha));
    }
    requireCurrent(main, head, integration, integrations.get(integration));
  }
  if (checks.some(check => !runs.has(jobLink.exec(check.link)?.[1]))) {
    throw new Error('UNVERIFIED: check is not from the verified build or security run');
  }

  const signature = rows => rows.map(row => JSON.stringify([row.name, row.bucket, row.link])).sort().join('\n');
  if (signature(checks) !== signature(readChecks()) || head !== readHead() || main !== readMain()) {
    throw new Error('UNVERIFIED: PR head, main, or checks changed during verification; retry');
  }
  console.log(`CURRENT CI: #${number} head ${head} tested main ${main}; ${checks.length} checks passed`);
}

if (require.main === module) {
  try {
    if (process.argv.length !== 3 || !/^[1-9]\d*$/.test(process.argv[2])) {
      throw new Error('Usage: node .github/scripts/merge-handoff.js <PR number>');
    }
    checkHandoff(process.argv[2]);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { checkoutSha, requireCurrent };
