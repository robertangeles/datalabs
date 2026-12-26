'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');

const SLOW_SQL = '-- vr: slow SQL\nCREATE TABLE public.slow_fixture (id integer PRIMARY KEY);';
module.exports = { SLOW_SQL };

if (require.main === module) {
  const file = process.argv[2];
  const source = fs.readFileSync(file, 'utf8');
  const entry = "function parseDDL(src, dialect = 'postgres', opts = {}) {";
  assert.equal(source.split(entry).length, 2, 'preview parser entry changed');
  fs.writeFileSync(file, source.replace(entry, `${entry}
  if (src.trim() === ${JSON.stringify(SLOW_SQL)}) {
    const { threadId } = require('node:worker_threads');
    const fs = require('node:fs');
    const marker = require('node:path').join(process.env.ER_USER_DATA, 'sql-parse-started');
    fs.writeFileSync(marker + '.tmp', JSON.stringify({ thread: threadId, at: Date.now() }));
    fs.renameSync(marker + '.tmp', marker);
    // Hold the parser thread past the main watchdog without burning CPU.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30_000);
  }`));
}