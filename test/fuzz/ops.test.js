// run: node test/fuzz/ops.test.js — seeded random sequences (5-40 operations) of the model's edit operations, with the invariants checked after every step.
// ER_FUZZ_SEEDS=N runs N sequences instead of the fixed set; ER_FUZZ_FROM=K starts at seed K. A failing seed is printed: ER_FUZZ_SEEDS=1 ER_FUZZ_FROM=<seed> reproduces it.
const { runSequence, STATS } = require('./fuzzlib.js');
const N = Number(process.env.ER_FUZZ_SEEDS) || 2000, FROM = Number(process.env.ER_FUZZ_FROM) || 1;
const t0 = Date.now(); let failed = 0, shown = 0;
for (let seed = FROM; seed < FROM + N; seed++) {
  try { runSequence(seed); } catch (e) { failed++; if (shown++ < Number(process.env.ER_FUZZ_SHOW || 5)) console.log(`FAIL seed ${seed}: ${e.message}`); if (process.env.ER_FUZZ_KEEPGOING !== '1') { process.exitCode = 1; break; } }
}
console.log(`ops fuzz: ${N} sequences from seed ${FROM}, ${failed} failed, ${((Date.now() - t0) / 1000).toFixed(1)}s`);
if (failed) process.exitCode = 1;
if (process.env.ER_FUZZ_STATS) console.log(JSON.stringify(STATS, null, 1));
