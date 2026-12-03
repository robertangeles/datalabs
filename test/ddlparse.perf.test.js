// run: node test/ddlparse.perf.test.js — the SQL file importer is linear and has a budget (security review M4: a single-line SQL Server script of 400 KB took 7.4 s, 800 KB of `COPY a FROM stdin;` lines 1.9 s, both quadratic).
const assert = require('assert');
const { parseDDL, dropCopyData } = require('../ddlparse.js');
const time = f => { const t0 = process.hrtime.bigint(); const r = f(); return { ms: Number(process.hrtime.bigint() - t0) / 1e6, r }; };

// ---- the shapes that were quadratic, at the sizes the review measured: now far below a second (the old code needed 7.4 s and 1.9 s), and 4x the data costs about 4x
const sqlserver = n => 'x '.repeat(n / 2), copies = n => 'COPY a FROM stdin;\n'.repeat(Math.ceil(n / 19)), copyWords = n => 'COPY '.repeat(n / 5), creates = n => 'CREATE TABLE [t] ([a] int); '.repeat(Math.ceil(n / 28)), createLines = n => 'CREATE TABLE a (x int)\n'.repeat(Math.ceil(n / 23));
for (const [name, mk, dialect, n, limit] of [['sqlserver single line', sqlserver, 'sqlserver', 400000, 1000], ['sqlserver single line of statements', creates, 'sqlserver', 400000, 1500], ['sqlserver CREATE per line (T-SQL needs no ;)', createLines, 'sqlserver', 400000, 1500], ['COPY ... FROM stdin; lines', copies, 'postgres', 800000, 1000], ['COPY words', copyWords, 'postgres', 400000, 1000], ['oracle lone /', n => '/\n'.repeat(n / 2), 'oracle', 400000, 1000]]) {
  const small = time(() => parseDDL(mk(n / 4), dialect)).ms, big = time(() => parseDDL(mk(n), dialect)).ms;
  assert.ok(big < limit, `${name}: ${n} bytes took ${big.toFixed(0)} ms (limit ${limit})`);
  assert.ok(big < Math.max(20, small) * 12, `${name}: 4x the data should cost about 4x, not more than 12x (${small.toFixed(1)} ms -> ${big.toFixed(1)} ms)`);
  console.log(`${name}: ${n / 4} bytes ${small.toFixed(0)} ms, ${n} bytes ${big.toFixed(0)} ms`);
}

// ---- stripping COPY data blocks is what the old regex did, on every shape
const OLD = src => src.replace(/(^COPY\b[^;]*\bFROM\s+stdin\s*;)[\s\S]*?^\\\.\s*$/gim, '$1');
const fixed = ['COPY t (a, b) FROM stdin;\n1\t2\n3\t4\n\\.\nSELECT 1;', 'copy t from STDIN ;\r\nrow\r\n\\.  \r\nnext', 'COPY t FROM stdin;\nrow\nno terminator ever\nCREATE TABLE x (a int);', 'x COPY t FROM stdin;\nrow\n\\.\n', 'COPY a\n  (x)\n  FROM stdin;\nrow\n\\.\nCOPY b FROM stdin;\nr\n\\.\nCREATE TABLE z (q int);', 'COPY t FROM file;\nCOPY u FROM stdin;\nrow\n\\.', 'COPY COPY FROM stdin;\nr\n\\.\n', 'COPY t FROM stdin;\n\\.\n\\.\nCOPY u FROM stdin;\n\\.', 'COPY t FROM stdin;\n\\.', '', 'COPY', 'COPY t FROM stdin;', '\\.\nCOPY t FROM stdin;\n\\.\n\n\n'];
for (const s of fixed) assert.strictEqual(dropCopyData(s), OLD(s), JSON.stringify(s));
let seed = 7; const rnd = n => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n, P = ['COPY ', 'a ', 'FROM ', 'stdin', ';', '\n', '\\.', ' ', '\r\n', 'copy ', 'STDIN', '(a,b)', 'x'];
for (let i = 0; i < 20000; i++) { let s = ''; for (let k = rnd(14); k >= 0; k--) s += P[rnd(P.length)]; assert.strictEqual(dropCopyData(s), OLD(s), JSON.stringify(s)); }

// ---- a budget: a file that cannot be read in time fails with a clear message instead of freezing
const big = 'CREATE TABLE t (a int);\n'.repeat(200000);
assert.throws(() => parseDDL(big, 'postgres', { budgetMs: 1 }), /too (large|complex)|longer than/i, 'a 1 ms budget cannot be met');
assert.ok(parseDDL(big.slice(0, 2400), 'postgres', { budgetMs: 5000 }).schema.tables.length >= 1, 'a budget that is met changes nothing');
assert.ok(parseDDL('CREATE TABLE t (a int);', 'postgres').schema.tables.length === 1, 'no budget: unbounded as before');

// ---- a realistic 5 MB dump
const dump = (() => { let s = 'SET x = 1;\n'; for (let i = 0; s.length < 5e6; i++) s += `CREATE TABLE public.t${i} (\n  id integer NOT NULL,\n  name character varying(80),\n  CONSTRAINT t${i}_pkey PRIMARY KEY (id)\n);\nCOPY public.t${i} (id, name) FROM stdin;\n1\tx\n2\ty\n\\.\n`; return s; })();
const r5 = time(() => parseDDL(dump, 'postgres')); assert.ok(r5.r.schema.tables.length > 10000); console.log(`5 MB dump, ${r5.r.schema.tables.length} tables: ${r5.ms.toFixed(0)} ms`);
console.log('ddlparse perf tests passed');
