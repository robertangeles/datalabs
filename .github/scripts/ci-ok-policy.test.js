'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { evaluate } = require('./ci-ok-policy');
const H = 'a'.repeat(40), T = 'b'.repeat(40), B = 'c'.repeat(40), W = 'd'.repeat(40);
const names = ['lint', 'package (ubuntu-latest)', 'build (ubuntu-latest)', 'build (windows-latest)', ...[1,2,3,4].map(n => `e2e (shard ${n}/4)`), 'audit', 'advisories', 'gitleaks', 'semgrep'];
function fixture() {
  const pr = { number: 7, base: { ref: 'main', repo: { id: 1 } }, head: { sha: H, ref: 'topic', repo: { id: 2 } } };
  const runs = [439136932,458975155].map((workflow_id, i) => ({ id: 10+i, workflow_id, run_number: 4, run_attempt: 2, event: 'pull_request', path: `.github/workflows/${i ? 'security' : 'build'}.yml`, repository: { id: 1 }, head_repository: { id: 2 }, head_branch: 'topic', head_sha: H, status: 'completed', conclusion: 'success', pull_requests: [{ number: 7, base: { ref: 'main', sha: B, repo: { id: 1 } }, head: { sha: H, repo: { id: 2 } } }] }));
  const jobs = runs.map((r,i) => (i ? names.slice(8) : names.slice(0, 8)).map(name => ({ name, head_sha: H, run_id: r.id, run_attempt: 2, status: 'completed', conclusion: 'success' })));
  const pages = [[{ context: 'qa-pass', state: 'success', creator: { id: 31173202, login: 'robertangeles' } }]];
  const calls = [], f = { pr, trustedSha: T, runs, jobs, pages, calls, hook: () => undefined };
  f.read = async (path, query) => {
    calls.push([path, query]);
    const override = f.hook(path, query); if (override !== undefined) return override;
    if (path.startsWith('/contents/')) { assert.match(path, /^\/contents\/\.github\/workflows\/(build|security)\.yml$/); assert.ok([T,B,f.pr.head.sha].includes(query.ref)); return { type: 'file', sha: W }; }
    if (path.includes('/workflows/')) { const i = path.includes('439136932') ? 0 : 1; assert.deepEqual(query, { event: 'pull_request', head_sha: f.pr.head.sha, per_page: 100 }); return { total_count: 1, workflow_runs: [runs[i]] }; }
    if (path.includes('/attempts/')) { const i = path.includes('/10/') ? 0 : 1; assert.equal(path, `/actions/runs/${runs[i].id}/attempts/${runs[i].run_attempt}/jobs`); assert.deepEqual(query, { per_page: 100 }); return { total_count: jobs[i].length, jobs: jobs[i] }; }
    assert.equal(path, `/commits/${f.pr.head.sha}/statuses`); assert.equal(query.per_page, 100); return f.pages[query.page-1] || [];
  };
  return f;
}
const check = f => evaluate(f);
const blocked = (v) => { assert.equal(typeof v, 'string'); assert.notEqual(v, 'success'); };
test('all twelve named jobs plus QA, exact REST routes', async () => {
  const f = fixture(), out = await check(f); assert.deepEqual(Object.keys(out).sort(), [...names,'qa-pass'].sort());
  assert.ok(Object.values(out).every(v => v === 'success')); assert.equal(f.calls.filter(([p]) => p.startsWith('/contents/')).length, 6);
});
for (const name of names) for (const state of ['missing','skipped','failure','cancelled','in_progress','unknown','duplicate','sha','attempt','run']) test(`${name}: ${state}`, async () => {
  const f = fixture(), group = names.indexOf(name) < 8 ? 0 : 1, j = f.jobs[group].find(j => j.name === name);
  if (state === 'missing') f.jobs[group] = f.jobs[group].filter(x => x !== j);
  else if (state === 'duplicate') f.jobs[group].push({...j});
  else if (state === 'sha') j.head_sha = T;
  else if (state === 'attempt') j.run_attempt = 1;
  else if (state === 'run') j.run_id = 99;
  else if (state === 'in_progress') j.status = state;
  else j.conclusion = state;
  const out = await check(f); blocked(out[name]); assert.equal(out['qa-pass'], 'success');
});
for (const field of ['repository','head_repository','head_branch','head_sha','event','workflow_id','path','binding','absent','baseSha','id','run_number','run_attempt']) test(`run binding: ${field}`, async () => {
  const f = fixture(), r = f.runs[0];
  if (field === 'binding') r.pull_requests[0].head.repo.id = 9;
  else if (field === 'absent') r.pull_requests = [];
  else if (field === 'baseSha') delete r.pull_requests[0].base.sha;
  else r[field] = 'UNTRUSTED';
  const out = await check(f); blocked(out.lint); assert.equal(out.audit, 'success'); assert.ok(!JSON.stringify(out).includes('UNTRUSTED'));
});
for (const [group, workflow] of ['build', 'security'].entries()) for (const state of ['cancelled','in_progress','unknown','failure']) test(`${workflow} run ${state} blocks with green jobs`, async () => {
  const f = fixture(); f.runs[group][state === 'in_progress' ? 'status' : 'conclusion'] = state;
  const out = await check(f); for (const { name } of f.jobs[group]) blocked(out[name]);
  const job = f.jobs[group][0]; job.conclusion = 'failure'; assert.equal((await check(f))[job.name], 'Job failed');
});
for (const ref of [H,B,T]) for (const mode of ['changed','missing','directory']) test(`workflow ${ref[0]} ${mode}`, async () => {
  const f = fixture(); f.hook = (p,q) => { if (p.includes('/contents/') && q.ref === ref) { if (mode === 'missing') throw Error('404'); return { type: mode === 'directory' ? 'dir' : 'file', sha: 'e'.repeat(40) }; } };
  blocked((await check(f)).lint);
});
test('newest run before completion; other PR excluded; unattributable latest blocks', async () => {
  const f = fixture(), older = structuredClone(f.runs[0]); older.run_number = 3;
  f.hook = p => p.includes('/workflows/439') ? { total_count: 2, workflow_runs: [older,f.runs[0]] } : undefined;
  f.runs[0].status = 'queued'; blocked((await check(f)).lint);
  f.runs[0].pull_requests = []; blocked((await check(f)).lint);
  f.runs[0].pull_requests = [{ number: 88 }]; assert.equal((await check(f)).lint, 'success');
});
test('current attempt cannot inherit previous jobs', async () => { const f = fixture(); f.runs[0].run_attempt = 3; blocked((await check(f)).lint); });
for (const endpoint of ['workflows','attempts']) for (const mode of ['throw','null','truncated','over100']) test(`${endpoint} ${mode}`, async () => {
  const f = fixture(); f.hook = p => { if (!p.includes(`/${endpoint}/`)) return; if (mode === 'throw') throw Error('UNTRUSTED'); if (mode === 'null') return null; return { total_count: mode === 'over100' ? 101 : 2, workflow_runs: [f.runs[0]], jobs: [f.jobs[0][0]] }; };
  const out = await check(f); blocked(out.lint); assert.equal(out['qa-pass'], 'success');
});
for (const mode of ['missing','login','id','case','revoked','neutral','wrongActor','malformed','unavailable']) test(`QA ${mode}`, async () => {
  const f = fixture(), s = f.pages[0][0];
  if (mode === 'missing') f.pages = [];
  else if (mode === 'login') s.creator.login = 'someone';
  else if (mode === 'id') s.creator.id++;
  else if (mode === 'case') s.context = 'QA-PASS';
  else if (mode === 'revoked' || mode === 'neutral') f.pages[0].unshift({...s, state: mode});
  else if (mode === 'wrongActor') f.pages[0].unshift({...s, creator: { id: 1, login: 'robertangeles' }});
  else f.hook = p => { if (p.endsWith('/statuses')) { if (mode === 'unavailable') throw Error('bad'); return {}; } };
  const out = await check(f); blocked(out['qa-pass']); assert.equal(out.lint, 'success');
});
test('QA pagination and bounded exhaustion', async () => {
  const f = fixture(), pass = f.pages[0]; f.pages = [Array.from({length:100}, () => ({context:'other'})),pass]; assert.equal((await check(f))['qa-pass'], 'success');
  f.pages = Array.from({length:20}, () => f.pages[0]); f.calls.length = 0; blocked((await check(f))['qa-pass']); assert.equal(f.calls.filter(([p]) => p.endsWith('/statuses')).length, 20);
});
test('fresh head invalidates approval; late exact-head PASS needs no new build', async () => {
  const f = fixture(); assert.equal((await check(f))['qa-pass'], 'success'); f.pr.head.sha = 'f'.repeat(40); f.pages = [];
  blocked((await check(f))['qa-pass']); blocked((await check(f)).lint);
  for (let i=0;i<2;i++) { f.runs[i].head_sha = f.pr.head.sha; f.runs[i].pull_requests[0].head.sha = f.pr.head.sha; f.jobs[i].forEach(j => { j.head_sha = f.pr.head.sha; }); }
  assert.equal((await check(f)).lint, 'success'); f.pages = fixture().pages; assert.ok(Object.values(await check(f)).every(v => v === 'success'));
});
for (const state of ['skipped','failure','cancelled']) test(`distinct job diagnostic for ${state}`, async () => {
  const f = fixture(); f.jobs[0][0].conclusion = state;
  assert.equal((await check(f)).lint, { skipped: 'Job was skipped', failure: 'Job failed', cancelled: 'Job was cancelled' }[state]);
});
for (const key of ['id','run_number','run_attempt']) for (const value of [0,-1,1.5,Number.MAX_SAFE_INTEGER+1,'2']) test(`unsafe ${key}: ${value}`, async () => {
  const f = fixture(); f.runs[0][key] = value; blocked((await check(f)).lint);
});
for (const field of ['baseRef','baseRepo','headSha','headRepo','duplicate','number']) test(`association ${field}`, async () => {
  const f = fixture(), p = f.runs[0].pull_requests[0];
  if (field === 'baseRef') p.base.ref = 'other';
  if (field === 'baseRepo') p.base.repo.id++;
  if (field === 'headSha') p.head.sha = T;
  if (field === 'headRepo') p.head.repo.id++;
  if (field === 'duplicate') f.runs[0].pull_requests.push(structuredClone(p));
  if (field === 'number') p.number++;
  blocked((await check(f)).lint);
});
test('newest run wins even when older failure is listed first', async () => {
  const f = fixture(), older = {...f.runs[0], run_number: 3, status: 'queued'};
  f.hook = p => p.includes('/workflows/439') ? {total_count:2, workflow_runs:[older,f.runs[0]]} : undefined;
  assert.equal((await check(f)).lint, 'success');
});
test('newest status across pages is authoritative; page 20 accepted', async () => {
  const f = fixture(), pass = f.pages[0][0], other = Array.from({length:100}, () => ({context:'other'}));
  f.pages = [other,[{...pass,state:'failure'},pass]]; blocked((await check(f))['qa-pass']);
  f.pages = [...Array.from({length:19}, () => other),[pass]]; assert.equal((await check(f))['qa-pass'], 'success');
});
test('invalid input makes no reads; diagnostics never echo input', async () => {
  const f = fixture(); f.pr.head.sha = '../UNTRUSTED'; const out = await check(f);
  Object.values(out).forEach(blocked); assert.equal(f.calls.length,0); assert.ok(!JSON.stringify(out).includes('UNTRUSTED'));
});
test('QA malformed entry and oversized page fail closed', async () => {
  const f = fixture(); f.pages = [[null,...f.pages[0]]]; blocked((await check(f))['qa-pass']);
  f.pages = [Array.from({length:101}, () => fixture().pages[0][0])]; blocked((await check(f))['qa-pass']);
});
