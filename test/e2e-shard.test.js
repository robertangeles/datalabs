const assert = require('assert').strict;
const { spawnSync } = require('child_process');
const path = require('path');
const test = require('node:test');

const run = (shard, filter) => spawnSync(process.execPath, [path.join(__dirname, 'e2e.js'), filter], {
  env: { ...process.env, E2E_SHARD: shard }, encoding: 'utf8', timeout: 15000,
});

test('invalid E2E_SHARD values fail before any rounds run', () => {
  for (const shard of ['', '1', '1.5/4', '1/4 ', '1/4\n', '1/2/4', '0/4', '5/4', '1/0', '1/9007199254740992']) {
    const result = run(shard, 'not an actual round name');
    assert.ifError(result.error);
    assert.equal(result.status, 1, JSON.stringify(shard));
    assert.match(result.stderr, /Invalid E2E_SHARD.*expected i\/n/, JSON.stringify(shard));
    assert.equal(result.stdout, '');
  }
});

test('a filter is applied before sharding, so a matching but empty shard succeeds', () => {
  const result = run('2/4', 'round0: new -> edit');
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /E2E shard 2\/4: selected 0 of 1 rounds/);
  assert.match(result.stdout, /0 passed, 0 skipped \(unverified\), 0 failed/);
});

test('a filter matching no rounds still fails with or without sharding', () => {
  const filter = 'not an actual round name';
  for (const shard of [undefined, '1/4']) {
    const result = run(shard, filter);
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /FAIL no round matches/);
  }
});
