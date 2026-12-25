# Check CI freshness before merge handoff

From a trusted checkout, run `node .github/scripts/merge-handoff.js <PR number>`
with authenticated `gh` access. Run it for the first PR in the merge lane, just
before handoff. This is a read-only snapshot, not merge approval or a replacement
for required reviews and branch protection.

- `CURRENT CI`: green build and security checks for the exact PR head tested the
  current `main`. Hand off the reported head and base; recheck if either moves.
- `STALE`: the recorded integration used older `main`. Refresh only the first PR
  in the merge lane and wait for fresh CI. Reviews can run in parallel; carry
  existing verdicts when only `main` was merged in and the patch ID is unchanged.
- `UNVERIFIED`: don't hand off as green. Pending or failed checks, missing logs,
  a changing snapshot, or checks outside the expected workflows need a recheck.

GitHub's green check rollup and Actions `head_sha` alone do not identify the
base actually tested. The script reads the checkout SHA from the `lint` and
`gitleaks` jobs, which use the default checkout for their respective workflows,
and verifies each integration commit's two parents. Review these anchors if either
workflow changes its checkout behavior. The script never posts a status, updates
a branch, or changes settings.
