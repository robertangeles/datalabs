const assert = require('node:assert/strict');
const test = require('node:test');
const { checkoutSha, requireCurrent } = require('../.github/scripts/merge-handoff');

// Parent pairs from the successful PR build and security job checkouts.
const cases = [
  [20, '262ec53c2285865e11e560bbf2a74530e932c0c7', 'e853d217f3c9cd978ea27ed0b8c4a6918a9b0708', 'b70fd3b8a13dacd77ca1fd3391bdf06b2c79fcf1'],
  [32, 'a1b8d851ee602e4aa0fd8000aac16aaf92250721', 'ee0ca82d0fe84c8f31db5a8322432835ff752682', '7c2cb186e8d506ad0e35e3fc43edfe002b28400e'],
  [39, '9af8a0e7f280528f98b8ff4507a028261299861c', '8f5de63a3e71dcf105b24688c22da625e5ebc044', '93eace5bfd27ae8430ccd04614da264f61b54ff9'],
];
const [, main, head, integration] = cases[2];
for (const [pr, testedBase, prHead, sha] of cases.slice(0, 2)) {
  test(`#${pr}: historical green CI is stale against newer main`, () => {
    assert.throws(() => requireCurrent(main, prHead, sha, [testedBase, prHead]), /STALE.*main/);
  });
}

test('#39: green integration used the then-current main and exact PR head', () => {
  assert.doesNotThrow(() => requireCurrent(main, head, integration, [main, head]));
});

test('missing or wrong integration parents do not prove freshness', () => {
  for (const parents of [[], [head], [main, integration], [head, main, integration]]) {
    assert.throws(() => requireCurrent(main, head, integration, parents), /UNVERIFIED/);
  }
});

test('reads the Actions checkout SHA, not another SHA in the log', () => {
  const prefix = 'lint\tRun actions/checkout\t2026-12-24T09:30:47Z ';
  const log = `${prefix}${head}\n${prefix}[command]/usr/bin/git log -1 --format=%H\n${prefix}${integration}\n`;
  assert.equal(checkoutSha(log), integration);
  for (const bad of ['', `${prefix}${integration}`, log + log]) {
    assert.throws(() => checkoutSha(bad), /UNVERIFIED/);
  }
});
