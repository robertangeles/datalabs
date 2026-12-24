const assert = require('assert').strict;
const { spawnSync } = require('child_process');
const path = require('path');
const test = require('node:test');

const run = (shard, filter, nodeArgs = []) => spawnSync(process.execPath, [...nodeArgs, path.join(__dirname, 'e2e.js'), filter], {
  env: { ...process.env, E2E_SHARD: shard }, encoding: 'utf8', timeout: 15000,
});

// Defer writes until the event loop turns, as with a slow stdout/stderr consumer.
const backpressure = `
  for (const stream of [process.stdout, process.stderr]) stream.cork();
  setImmediate(() => {
    for (const stream of [process.stdout, process.stderr]) stream.uncork();
  });
`;

// Observe real registrations and replace only their callbacks, so the CLI dispatches
// every selected round without opening Electron or depending on database servers.
const makeProbe = (failFirst = false) => `
  const assert = require('node:assert/strict');
  const { registerHooks } = require('node:module');
  const entry = require('node:url').pathToFileURL(process.argv[1]).href;
  registerHooks({ load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (url !== entry) return loaded;
    const parts = loaded.source.toString().split('=> rounds.push([name, fn, ms])');
    assert.equal(parts.length, 2, 'expected one round registration callback to instrument');
    return { ...loaded, source: parts.join(
      "=> { console.log('  REGISTERED', name); const first = !rounds.length; " +
      "rounds.push([name, () => { if (${failFirst} && first) throw new Error('synthetic round failure'); }, ms]); }"
    ) };
  } });
  require(process.argv[1]);
`;

const readNames = (stdout, prefix) => stdout.split(/\r?\n/)
  .filter(line => line.startsWith(prefix)).map(line => line.slice(prefix.length));

const manifest = (shard, filter = '') => {
  const result = run(shard, filter, ['--eval', makeProbe()]);
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return {
    registered: readNames(result.stdout, '  REGISTERED '),
    selected: readNames(result.stdout, '  SELECTED '),
    dispatched: readNames(result.stdout, 'PASS '),
  };
};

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

test('the unsharded runner dispatches rounds in registration order', () => {
  const { registered, dispatched, selected } = manifest();
  assert.notDeepEqual(registered, [...registered].sort(), 'the registration order must differ from sorted order');
  assert.deepEqual(dispatched, registered, 'unsharded dispatch matches registration order');
  assert.deepEqual(selected, [], 'no shard manifest is printed for a serial run');
});

for (const failFirst of [false, true]) {
  test(`the runner drains output before exit ${Number(failFirst)}`, () => {
    const result = run(undefined, '', ['--eval', backpressure + makeProbe(failFirst)]);
    assert.ifError(result.error);
    assert.equal(result.status, Number(failFirst), result.stderr);
    const registered = readNames(result.stdout, '  REGISTERED ');
    assert.ok(registered.length > 1);
    assert.deepEqual(readNames(result.stdout, 'PASS '), registered.slice(Number(failFirst)));
    if (failFirst) {
      assert.ok(result.stdout.includes(`FAIL ${registered[0]}`));
      assert.match(result.stdout, /Error: synthetic round failure/);
    }
    assert.ok(result.stdout.trimEnd().endsWith(
      `${registered.length - Number(failFirst)} passed, 0 skipped (unverified), ${Number(failFirst)} failed`
    ));
  });
}

test('argument errors drain diagnostics before exit 1', () => {
  const filter = 'not an actual round name';
  const invalid = run('', filter, ['--eval', backpressure + 'require(process.argv[1]);']);
  const unmatched = run(undefined, filter, ['--eval', backpressure + 'require(process.argv[1]);']);
  for (const result of [invalid, unmatched]) {
    assert.ifError(result.error);
    assert.equal(result.status, 1);
  }
  assert.match(invalid.stderr, /Invalid E2E_SHARD.*expected i\/n/);
  assert.match(unmatched.stdout, /FAIL no round matches/);
});

for (const filter of ['', 'round0:']) {
  test(`four shards partition ${filter ? 'the filtered' : 'all'} real rounds`, () => {
    const { registered } = manifest();
    const eligible = registered.filter(name => name.includes(filter)).sort();
    const total = 4;
    assert.ok(eligible.length >= total, 'each shard must have a nonempty expected membership');
    if (filter) assert.ok(eligible.length < registered.length, 'the filter must exclude some rounds');
    const seen = new Set();
    for (let index = 0; index < total; index++) {
      const shard = `${index + 1}/${total}`;
      const { selected, dispatched } = manifest(shard, filter);
      const goldenThread = 'round20: import a model file, walk the golden thread, and export Databricks and Snowflake';
      const expected = eligible.filter((name, i) =>
        (!filter && name === goldenThread ? 2 : i % total) === index);
      const label = `${filter ? 'filtered ' : ''}shard ${shard}`;
      assert.deepEqual(dispatched, expected, `${label} dispatch matches sorted membership`);
      assert.deepEqual(selected, dispatched, `${label} reports exactly the rounds it dispatches`);
      for (const name of dispatched) {
        assert.ok(!seen.has(name), `round dispatched more than once: ${name}`);
        seen.add(name);
      }
    }
    assert.deepEqual([...seen].sort(), eligible, 'the shard union covers every eligible round');
  });
}
