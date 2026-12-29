'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { PROVIDER_TERMS } = require('../ai-providers.js');
const { staleTerms } = require('../.github/scripts/check-provider-terms.js');

// Today's routes and verified flags with a fixed date, so ordinary PRs do not go red as real dates age.
const now = Date.parse('2026-12-25T12:00:00Z');
const table = Object.fromEntries(Object.entries(PROVIDER_TERMS).map(([k, v]) => [k, { ...v, checked: '2026-12-21' }]));
const withRow = (route, change) => ({ ...table, [route]: { ...table[route], ...change } });

test('DR-23: today\'s routes pass with the oldest row at 89 or 90 days', () => {
  assert.deepEqual(staleTerms(table, now), []);
  assert.deepEqual(staleTerms(withRow('openai', { checked: '2026-09-27' }), now), []); // 89 days
  assert.deepEqual(staleTerms(withRow('openai', { checked: '2026-09-26' }), now), []); // 90 days
});

test('DR-23: a 91-day-old, future, unverified or missing selectable row fails', () => {
  for (const route of ['openai', 'openrouter', 'local']) {
    for (const change of [{ checked: '2026-09-25' }, { checked: '2026-12-26' }, { verified: false }]) {
      assert.deepEqual(staleTerms(withRow(route, change), now), [route]);
    }
  }
  const { openrouter, ...rest } = table;
  assert.ok(openrouter);
  assert.deepEqual(staleTerms(rest, now), ['openrouter']);
});

test('DR-23: both release builds run the check before npm ci and packaging', () => {
  const jobs = fs.readFileSync(path.join(__dirname, '../.github/workflows/build.yml'), 'utf8')
    .split(/\r?\n(?= {2}[\w-]+:\r?\n)/).filter(job => job.includes('run: npx electron-builder --publish never'));
  assert.equal(jobs.length, 2);
  for (const job of jobs) {
    assert.match(job, /if: startsWith\(github\.ref, 'refs\/tags\/'\)\r?\n\s+run: node \.github\/scripts\/check-provider-terms\.js[\s\S]*run: npm ci[\s\S]*run: npx electron-builder --publish never/);
  }
});
