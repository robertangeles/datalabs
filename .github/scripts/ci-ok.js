'use strict';
const { readFileSync } = require('node:fs');
const { evaluate } = require('./ci-ok-policy.js');

const repo = 'robertangeles/datalabs';
const fullSha = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);

function eventHead(name, event) {
  if (name === 'pull_request_target') return event.pull_request?.head?.sha;
  if (name === 'workflow_run' && event.workflow_run?.event === 'pull_request') return event.workflow_run.head_sha;
  if (name === 'status' && event.context?.toLowerCase() === 'qa-pass') return event.sha;
}

async function reconcile({ request, eventName, event, trustedSha, detailsUrl, decide = evaluate }) {
  const sha = eventHead(eventName, event);
  if (!fullSha(sha)) return;
  if (!fullSha(trustedSha)) throw new Error('Missing trusted evaluator SHA');

  const current = pr => pr?.state === 'open' && pr.base?.ref === 'main' && pr.base.repo?.id === 1478761325
    && pr.head?.sha === sha;
  const matches = [];
  for (let page = 1; ; page++) {
    if (page > 20) throw new Error('Incomplete PR lookup');
    const pulls = await request('/pulls', { base: 'main', state: 'open', per_page: 100, page });
    if (!Array.isArray(pulls)) throw new Error('Invalid PR lookup');
    matches.push(...pulls.filter(current));
    if (pulls.length < 100) break;
  }
  if (!matches.length) return; // An old event is not evidence for a newer head.

  let rows = [['PR binding', 'multiple open PRs share this head']];
  if (matches.length === 1) {
    const { number } = matches[0];
    if (!Number.isSafeInteger(number) || number < 1) throw new Error('Invalid PR number');
    const path = `/pulls/${number}`;
    const pr = await request(path);
    if (!current(pr) || pr.number !== number) return;
    rows = Object.entries(await decide({ read: (path, query) => request(path, query), pr, trustedSha }));
    const live = await request(path);
    if (!current(live) || live.number !== number || live.head.repo?.id !== pr.head.repo?.id
      || live.head.ref !== pr.head.ref) return;
  }

  const conclusion = rows.length && rows.every(([, result]) => result === 'success') ? 'success' : 'failure';
  const data = await request('/check-runs', undefined, {
    name: 'ci-ok', head_sha: sha, status: 'completed', conclusion, details_url: detailsUrl,
    output: {
      title: `Advisory CI and QA: ${conclusion}`,
      summary: rows.map(([check, result]) => `- ${check}: ${result}`).join('\n') || 'No evidence returned.',
    },
  });
  if (data?.head_sha !== sha || data.name !== 'ci-ok' || data.conclusion !== conclusion || data.status !== 'completed') {
    throw new Error('GitHub did not confirm the advisory result on the evaluated head');
  }
}

async function request(path, query, body) {
  const url = new URL(`https://api.github.com/repos/${repo}${path}`);
  url.search = new URLSearchParams(query);
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
    redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json', 'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  if (!response.ok) throw new Error(`GitHub API returned HTTP ${response.status}`);
  return response.json();
}

if (require.main === module) {
  (async () => {
    const { GITHUB_REPOSITORY, GITHUB_REF, GITHUB_EVENT_NAME, GITHUB_EVENT_PATH, GITHUB_SHA, GITHUB_RUN_ID } = process.env;
    if (GITHUB_REPOSITORY !== repo || GITHUB_REF !== 'refs/heads/main') throw new Error('Expected trusted main');
    await reconcile({
      request, eventName: GITHUB_EVENT_NAME, event: JSON.parse(readFileSync(GITHUB_EVENT_PATH, 'utf8')),
      trustedSha: GITHUB_SHA, detailsUrl: `https://github.com/${repo}/actions/runs/${GITHUB_RUN_ID}`,
    });
  })().catch(error => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { reconcile };
