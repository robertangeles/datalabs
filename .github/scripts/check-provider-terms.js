'use strict';
// Release gate (DR-23), offline: every selectable provider route needs verified terms checked within 90 days.

const { TARGETS, PROVIDER_TERMS, isTermsDateCurrent } = require('../../ai-providers.js');

// Routes that are deliberately not offered while unverified. Any other unverified row fails the release.
const OFF = new Set(['openai-siwc', 'xai-oauth', 'meta-muse-code']);

function staleTerms(table, nowMs) {
  const enabled = Object.keys(TARGETS).filter(id => TARGETS[id].enabled);
  return [...new Set([...enabled, ...Object.keys(table)])].filter(route => {
    const row = table[route];
    if (OFF.has(route) && row?.verified !== true) return false;
    return row?.verified !== true || !isTermsDateCurrent(row.checked, nowMs);
  });
}

module.exports = { staleTerms };

if (require.main === module) {
  const bad = staleTerms(PROVIDER_TERMS, Date.now());
  for (const route of bad) {
    const row = PROVIDER_TERMS[route];
    console.error(`DR-23 FAIL: ${route} checked=${row?.checked ?? 'missing'} verified=${row?.verified ?? 'missing'}`);
  }
  if (bad.length) {
    console.error('Re-check these terms against primary sources before releasing (limit: 90 days).');
    process.exitCode = 1;
  } else console.log('DR-23 PASS: every selectable provider has verified terms checked within 90 days.');
}
