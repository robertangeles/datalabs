// run: node test/denormalize.test.js — Denormalization Mapping: what each wizard may start from, what each mapping leaves, the DDL, persistence and hostile input.
const assert = require('assert');
const m = require('../model.js'), d = require('../ddl.js'), DN = require('../denormalize.js'), REPO = require('../repo.js');
const clone = o => JSON.parse(JSON.stringify(o));
const E = (id, n, cols = []) => ({ id, n, x: 10, y: 10, a: [{ id: id + 'k', n: n + ' Id', t: 'CHAR(10)', pk: true }, ...cols.map(c => ({ id: id + c, n: c, t: 'CHAR(10)', pk: false }))] });
function model() { // the setup: Par11 -> Chi11 (1:1), ParN -> ChiN (identifying), MrgA / MrgB (unrelated, same column), Customer -> Order
  const M = { v: 2, target: 'postgres', e: [E('p11', 'Par11'), E('c11', 'Chi11', ['c11_val']), E('pn', 'ParN'), E('cn', 'ChiN', ['cn_val']), E('cu', 'Customer'), E('or', 'Order'), E('ma', 'MrgA'), E('mb', 'MrgB')], r: [] };
  M.e.find(e => e.id === 'ma').a = [{ id: 'mak', n: 'Mrg Id', t: 'CHAR(10)', pk: false }]; M.e.find(e => e.id === 'mb').a = [{ id: 'mbk', n: 'Mrg Id', t: 'CHAR(10)', pk: false }];
  m.addRel(M, 'p11', 'c11', { card: '1:1' }); m.addRel(M, 'pn', 'cn', { ident: true }); m.addRel(M, 'cu', 'or'); m.syncFks(M);
  assert.strictEqual(m.validate(M), null); return M;
}
const names = M => M.e.map(e => e.n + ':' + e.a.map(a => a.n).join('|'));
const apply = (M, ...recs) => { const X = clone(M); X.dn = recs.map((r, i) => ({ id: 'm' + i, n: 'Map' + i, ...r })); assert.strictEqual(m.validate(X), null, 'the records are valid'); const skipped = DN.applyTo(X); assert.deepStrictEqual(skipped, [], 'every mapping fits: ' + JSON.stringify(skipped)); const D = clone(X); delete D.dn; assert.strictEqual(m.validate(D), null, 'the derived model is a valid model'); return X; };
const tab = (X, n) => X.e.find(e => e.n === n);

// ---- what each wizard may start from (enablement)
{
  const M = model(), av = (...t) => Object.entries(DN.available(M, t)).filter(([, v]) => v).map(([k]) => k).join();
  assert.strictEqual(av('p11', 'c11'), 'rollup,rolldown', 'two related tables (also 1:1 and non-identifying)'); assert.strictEqual(av('c11', 'p11'), 'rollup,rolldown'); assert.strictEqual(av('cu', 'or'), 'rollup,rolldown');
  assert.strictEqual(av('c11'), 'hsplit,vsplit', 'one table'); assert.strictEqual(av('ma', 'mb'), 'merge', 'two unrelated tables with the same key');
  assert.strictEqual(av('ma', 'cu'), '', 'unrelated tables with different keys: everything is grey'); assert.strictEqual(av(), '');
  assert.strictEqual(DN.available(M, [], 'c11c11_val').colmap, true, 'a column selected in the explorer'); assert.strictEqual(DN.available(M, ['c11']).colmap, false);
  assert.strictEqual(DN.defaultName(M, 'rollup', 'Par11'), 'Par11_Rollup_Reshaping_1'); assert.strictEqual(DN.defaultName({ dn: [{ n: 'par11_rollup_reshaping_1' }] }, 'rollup', 'Par11'), 'Par11_Rollup_Reshaping_2');
  assert.strictEqual(DN.defaultName(M, 'hsplit', 'Chi11'), 'Chi11_Split_by_Rows_Reshaping_1'); assert.strictEqual(DN.defaultName(M, 'merge', 'MrgA'), 'MrgA_Combine_Tables_Reshaping_1'); assert.strictEqual(DN.defaultName(M, 'colmap', 'cn_val'), 'cn_val_Column_Remap_Reshaping_1');
  assert.strictEqual(DN.defaultRep(M, 'p11', 'c11'), 1); const N = clone(M); N.r[0].cd = 'n'; N.r[0].cn = 3; assert.strictEqual(DN.defaultRep(N, 'p11', 'c11'), 3, 'the default is the cardinality of the relationship');
}
// ---- Rollup: the parent absorbs the child's non-key columns, repeated (c, c_1, c_2); the child's own key and its key to the parent are discarded
{
  const M = model(), X = apply(M, { kind: 'rollup', parent: 'p11', kids: ['c11'], rep: 3 });
  assert.deepStrictEqual(names(X).filter(x => /^Par11/.test(x)), ['Par11:Par11 Id|c11_val|c11_val_1|c11_val_2']); assert.ok(!tab(X, 'Chi11'), 'the child is gone'); assert.strictEqual(X.r.filter(r => r.c === 'c11' || r.p === 'c11').length, 0);
  const Y = apply(M, { kind: 'rollup', parent: 'pn', kids: ['cn'], rep: 2 }); assert.deepStrictEqual(names(Y).filter(x => /^ParN/.test(x)), ['ParN:ParN Id|cn_val|cn_val_1']);
  const sql = d.sql(X, 'postgres'); assert.ok(/CREATE TABLE "Par11"/.test(sql) && !/Chi11/.test(sql) && /c11_val_2/.test(sql), sql); assert.ok(/CONSTRAINT "PK\d+_1" PRIMARY KEY \("Par11 Id"\)/.test(sql), 'the parent key constraint is renamed PK<n>_1');
  assert.strictEqual(d.sql(M, 'postgres'), d.sql((() => { const Z = clone(M); Z.dn = []; return Z; })(), 'postgres'), 'no mappings: nothing changes');
  // the child's other foreign keys are absorbed; the child's own children hang from the parent
  const G = model(); m.addRel(G, 'cu', 'c11'); m.addRel(G, 'c11', 'ma'); m.syncFks(G); G.e.find(e => e.id === 'ma').a.forEach(a => { if (!a.fk) a.pk = false; });
  const R = apply(G, { kind: 'rollup', parent: 'p11', kids: ['c11'], rep: 1 });
  assert.ok(R.r.some(r => r.p === 'cu' && r.c === 'p11') && R.r.some(r => r.p === 'p11' && r.c === 'ma'), JSON.stringify(R.r.map(r => r.p + '>' + r.c)));
  assert.ok(tab(R, 'Par11').a.some(a => a.n === 'Customer Id'), 'absorbed foreign key'); assert.ok(tab(R, 'MrgA').a.some(a => a.n === 'Par11 Id' && a.fk), 'the grandchild now points at the parent\'s key');
  assert.strictEqual(m.validate(R), null);
}
// ---- Rolldown: the parent goes; each child keeps its key and gets the parent's columns, the parent's key as ordinary columns
{
  const M = model(), X = apply(M, { kind: 'rolldown', parent: 'p11', kids: ['c11'] });
  assert.deepStrictEqual(names(X).filter(x => /^Chi11/.test(x)), ['Chi11:Chi11 Id|Par11 Id|c11_val']); assert.ok(!tab(X, 'Par11')); const c = tab(X, 'Chi11'); assert.ok(c.a.find(a => a.n === 'Par11 Id') && !c.a.find(a => a.n === 'Par11 Id').fk && !c.a.find(a => a.n === 'Par11 Id').pk, 'plain native non-key column');
  const Y = apply(M, { kind: 'rolldown', parent: 'pn', kids: ['cn'] }); assert.ok(tab(Y, 'ChiN').a.find(a => a.n === 'ParN Id').pk, 'an identifying relationship: the key group is the combination');
  const G = model(); m.addRel(G, 'cu', 'p11'); m.addRel(G, 'p11', 'ma'); m.syncFks(G); // the parent has its own parent (Customer) and another child (MrgA)
  const R = apply(G, { kind: 'rolldown', parent: 'p11', kids: ['c11'] });
  assert.ok(R.r.some(r => r.p === 'cu' && r.c === 'c11'), 'the parent\'s foreign key relationship moves to the child'); assert.ok(R.r.some(r => r.p === 'c11' && r.c === 'ma'), 'other children are re-linked to the (first) child');
  assert.ok(tab(R, 'MrgA').a.some(a => a.n === 'Chi11 Id' && a.fk), 'their foreign key columns follow the child\'s key'); assert.strictEqual(m.validate(R), null); assert.ok(d.sql(R, 'postgres').includes('REFERENCES "Chi11"'));
}
// ---- Horizontal and Vertical split: copies named <T>_1.., Entity Name kept, relationships per Keep?, PK names <PK>_<n>
{
  const M = model(), parts = DN.splitParts(tab(M, 'Chi11'), 2); assert.deepStrictEqual(parts.map(p => [p.tn, p.en]), [['Chi11_1', 'Chi11'], ['Chi11_2', 'Chi11']]);
  const X = apply(M, { kind: 'hsplit', t: 'c11', parts }); assert.deepStrictEqual(names(X).filter(x => /^Chi11/.test(x)), ['Chi11:Chi11 Id|c11_val|Par11 Id', 'Chi11:Chi11 Id|c11_val|Par11 Id']);
  assert.deepStrictEqual(X.e.filter(e => e.n === 'Chi11').map(e => e.pn), ['Chi11_1', 'Chi11_2']); assert.strictEqual(X.r.filter(r => r.p === 'p11').length, 2, 'each part has its own relationship from the parent');
  const sql = d.sql(X, 'postgres'); assert.ok(/CREATE TABLE "Chi11_1"/.test(sql) && /CREATE TABLE "Chi11_2"/.test(sql) && !/CREATE TABLE "Chi11"\(/.test(sql), sql); assert.ok(/"PK\d+_2" PRIMARY KEY/.test(sql), 'PK name <PK>_<n>');
  assert.strictEqual((sql.match(/REFERENCES "Par11"/g) || []).length, 2);
  // Keep? unticked: no relationship for that part, and its key column becomes an ordinary column
  const K = apply(M, { kind: 'hsplit', t: 'c11', parts, drop: [M.r[0].id + ':2'] }); assert.strictEqual(K.r.filter(r => r.p === 'p11').length, 1); assert.ok(!K.e.find(e => e.pn === 'Chi11_2').a.some(a => a.fk), 'the unkept relationship leaves a native column');
  // vertical: each part gets the key columns (PK and FK); the other columns are distributed (one, several, all or none)
  const V = apply(M, { kind: 'vsplit', t: 'c11', parts, cols: [['c11c11_val'], []] });
  assert.deepStrictEqual(V.e.filter(e => e.n === 'Chi11').map(e => e.a.map(a => a.n).join('|')), ['Chi11 Id|c11_val|Par11 Id', 'Chi11 Id|Par11 Id']); assert.strictEqual(V.r.filter(r => r.p === 'p11').length, 2);
  assert.strictEqual(m.validate(V), null);
  // a recursive relationship is duplicated per part (Emp_1 -> Emp_1)
  const S = { v: 2, target: 'postgres', e: [E('em', 'Emp', ['MgrAlt'])], r: [] }; m.addRel(S, 'em', 'em', { resolve: { emk: { action: 'role', name: 'Boss No' } } }); m.syncFks(S);
  const T = apply(S, { kind: 'vsplit', t: 'em', parts: DN.splitParts(S.e[0], 2), cols: [[], ['emMgrAlt']] });
  assert.ok(T.r.length === 2 && T.r.every(r => r.p === r.c) && new Set(T.r.map(r => r.p)).size === 2, 'Emp_1 -> Emp_1 and Emp_2 -> Emp_2'); assert.strictEqual(m.validate(T), null); assert.ok(/CREATE TABLE "Emp_2"/.test(d.sql(T, 'postgres')));
  // splits of splits get their own derived tables
  const SS = apply(M, { kind: 'hsplit', t: 'c11', parts }, { kind: 'hsplit', t: 'c11-s1', parts: DN.splitParts({ n: 'Chi11', pn: 'Chi11_1' }, 2) }); assert.deepStrictEqual(SS.e.filter(e => e.n === 'Chi11').map(e => e.pn).sort(), ['Chi11_1_1', 'Chi11_1_2', 'Chi11_2']);
  // submodels: the Submodel check box
  const D = clone(M); D.diagrams = [{ id: 'sm', n: 'Sub', objs: [{ id: 'c11', x: 1, y: 2 }] }]; const Q = apply(D, { kind: 'hsplit', t: 'c11', parts: [{ ...parts[0], sub: true }, parts[1]] }); assert.deepStrictEqual(Q.diagrams[0].objs.map(o => o.id), ['c11-s1']);
}
// ---- Table merge: same-named columns become one; the first table stays
{
  const M = model(), X = apply(M, { kind: 'merge', tabs: ['ma', 'mb'], base: 'ma', tn: 'MrgA', en: 'MrgA' });
  assert.strictEqual(X.e.length, M.e.length - 1); assert.deepStrictEqual(tab(X, 'MrgA').a.map(a => a.n), ['Mrg Id']); assert.ok(!tab(X, 'MrgB'));
  const Y = apply(M, { kind: 'merge', tabs: ['ma', 'mb'], base: 'mb', tn: 'Merged', en: 'Merged Entity', own: 'dbo' }); assert.ok(/CREATE TABLE "Merged"/.test(d.sql(Y, 'postgres').replace('"dbo".', '')) || /dbo/.test(d.sql(Y, 'postgres', { owner: true }))); assert.strictEqual(tab(Y, 'Merged Entity').sc, 'dbo');
  const G = model(); m.addRel(G, 'cu', 'mb'); m.syncFks(G); const Z = apply(G, { kind: 'merge', tabs: ['ma', 'mb'], base: 'ma', tn: 'MrgA', en: 'MrgA' }); // MrgB had a foreign key: the merged table has it
  assert.ok(Z.r.some(r => r.p === 'cu' && r.c === 'ma')); assert.ok(tab(Z, 'MrgA').a.some(a => a.n === 'Customer Id' && a.fk));
}
// ---- Column mapping: the column is copied (not moved) to another table
{
  const M = model(), X = apply(M, { kind: 'colmap', col: 'cncn_val', to: 'or' });
  assert.deepStrictEqual(tab(X, 'Order').a.map(a => a.n), ['Order Id', 'Customer Id', 'cn_val']); assert.ok(tab(X, 'ChiN').a.some(a => a.n === 'cn_val'), 'the source keeps its column');
  const c = tab(X, 'Order').a.find(a => a.n === 'cn_val'); assert.strictEqual(c.t, 'CHAR(10)'); assert.ok(!c.pk && !c.nn);
  const os = d.sql(X, "postgres"); assert.ok(/CREATE TABLE "Order"\([^;]*"Customer Id"\s+character\(10\)\s+NOT NULL,\s*cn_val\s+character\(10\)\s*,/.test(os), os); // the Order DDL after the mapping (cn_val nullable, after its FK)
  const Y = clone(X); Y.dn.push({ id: 'again', n: 'again', kind: 'colmap', col: 'cncn_val', to: 'or' }); const Z = clone(M); Z.dn = Y.dn; assert.deepStrictEqual(DN.applyTo(Z), ['again'], 'a name conflict: the mapping is skipped, not applied twice');
}
// ---- a mapping whose tables are gone is skipped, the rest still apply; Where Used
{
  const M = model(); M.dn = [{ id: 'a', n: 'A', kind: 'rollup', parent: 'p11', kids: ['c11'], rep: 1 }, { id: 'b', n: 'B', kind: 'hsplit', t: 'gone', parts: [{ tn: 'g_1', en: 'g' }] }];
  const X = clone(M); assert.deepStrictEqual(DN.applyTo(X), ['b']); assert.ok(!tab(X, 'Chi11'));
  const w = DN.describe(M); assert.deepStrictEqual(w.map(x => [x.title, x.pre, x.post, x.applies]), [['Roll Up Denormalization: A', ['Par11', 'Chi11'], ['Par11'], true], ['Split by Rows: B', [], [], false]]);
}
// ---- the physical model owns its mappings: persistence, another physical model starts without them
{
  const M = model(); const a = m.addPhysical(M, 'A'); m.activatePhysical(M, a.id); M.dn = [{ id: 'a', n: 'Roll', d: 'why', kind: 'rollup', parent: 'p11', kids: ['c11'], rep: 2 }]; m.syncPhysical(M); assert.strictEqual(m.validate(M), null);
  const b = m.addPhysical(M, 'B'); assert.strictEqual(b.dn, undefined, 'a new physical model does not inherit the mappings'); m.activatePhysical(M, b.id); assert.strictEqual(M.dn, undefined);
  assert.ok(!/Chi11/.test(d.sql(m.physicalView(M, a.id), 'postgres')) && /Chi11/.test(d.sql(m.physicalView(M, b.id), 'postgres')), 'the mapping belongs to one physical model');
  m.activatePhysical(M, a.id); const back = REPO.fromFiles(REPO.toFiles(M)).model; assert.deepStrictEqual(back.dn, M.dn); assert.deepStrictEqual(back.physical.find(p => p.id === a.id).dn, M.dn); assert.strictEqual(d.sql(back, 'postgres'), d.sql(M, 'postgres'));
  const old = model(); assert.strictEqual(old.dn, undefined); assert.ok(d.sql(old, 'postgres').includes('CREATE TABLE "Chi11"'), 'a model without mappings is untouched');
}
// ---- hostile input: names, ids, counts and text are checked by validate; the SQL quotes whatever names remain
{
  const M = model(), bad = (rec, re) => { const X = clone(M); X.dn = [{ id: 'x', n: 'N', ...rec }]; const e = m.validate(X); assert.ok(e && (!re || re.test(e)), JSON.stringify(rec) + ' -> ' + e); };
  const ok = { kind: 'hsplit', t: 'c11', parts: [{ tn: 'T_1', en: 'T' }] };
  bad({ ...ok, parts: [{ tn: 'a\nDROP TABLE x', en: 'T' }] }); bad({ ...ok, parts: [{ tn: 'T', en: 'T ' }] }); bad({ ...ok, parts: [{ tn: 'T', en: 'T', own: 'a.b' }] }); bad({ ...ok, parts: [] });
  bad({ ...ok, parts: Array.from({ length: 51 }, () => ({ tn: 'T', en: 'T' })) }); bad({ ...ok, t: 'x"><img src=x onerror=1>' }); bad({ ...ok, t: 'a'.repeat(65) }); bad({ ...ok, drop: ['a\nb'] });
  bad({ kind: 'rollup', parent: 'p11', kids: ['c11'], rep: 0 }); bad({ kind: 'rollup', parent: 'p11', kids: ['c11'], rep: 1e9 }); bad({ kind: 'rollup', parent: 'p11', kids: Array.from({ length: 201 }, () => 'c11'), rep: 1 }); bad({ kind: 'rollup', parent: 'p11', kids: 'c11', rep: 1 });
  bad({ kind: 'vsplit', t: 'c11', parts: ok.parts }); bad({ kind: 'vsplit', t: 'c11', parts: ok.parts, cols: [[], []] }); bad({ kind: 'nope' }); bad({ kind: 'colmap', col: 1, to: 'x' }); bad({ kind: 'merge', tabs: ['a'], base: 'a', tn: 'x', en: 'y' });
  bad({ ...ok, n: 'x\u0000' }); bad({ ...ok, n: '' }); bad({ ...ok, d: 'x'.repeat(5001) }); bad({ ...ok, id: 'a b' }); assert.ok(m.validate({ ...clone(M), dn: 'x' }), 'not a list'); assert.ok(m.validate({ ...clone(M), dn: Array.from({ length: 1001 }, (_, i) => ({ id: 'i' + i, n: 'N', kind: 'colmap', col: 'a', to: 'b' })) }));
  const dup = clone(M); dup.dn = [{ id: 'x', n: 'A', kind: 'colmap', col: 'a', to: 'b' }, { id: 'x', n: 'B', kind: 'colmap', col: 'a', to: 'b' }]; assert.ok(m.validate(dup), 'ids are unique');
  // a name with quotes and SQL in it reaches the script only as one quoted identifier
  const X = clone(M); X.dn = [{ id: 'x', n: 'N', kind: 'hsplit', t: 'c11', parts: [{ tn: 'x"; DROP TABLE "Par11"; --', en: 'Chi11' }, { tn: "y'; DROP TABLE z; --", en: 'Chi11' }] }]; assert.strictEqual(m.validate(X), null);
  const sql = d.sql(X, 'postgres'); assert.ok(sql.includes('"x""; DROP TABLE ""Par11""; --"'), sql);
  assert.ok(!sql.split('\n').some(l => /^\s*DROP TABLE "Par11"/.test(l) && !l.includes('""')), 'the quote is doubled, so the DROP stays inside the identifier');
  // a model with a mapping that cannot apply (or a hostile hand-edited one) still exports: the mapping is skipped
  const Y = clone(M); Y.dn = [{ id: 'z', n: 'Z', kind: 'rollup', parent: 'gone', kids: ['nope'], rep: 1 }]; assert.ok(d.sql(Y, 'postgres').includes('CREATE TABLE "Par11"'));
}
// ---- the result is bounded: chained mappings multiply, so what a mapping would make is checked first (security review)
{
  const wide = (n, k) => Array.from({ length: k }, (_, i) => 'col' + n + '_' + i);
  const chain = () => { const M = { v: 2, target: 'postgres', e: [], r: [] }; for (let i = 0; i < 6; i++) M.e.push(E('t' + i, 'T' + i, wide(i, 5))); for (let i = 0; i < 5; i++) m.addRel(M, 't' + i, 't' + (i + 1), { ident: true }); m.syncFks(M); return M; };
  const cols = X => X.e.reduce((n, e) => n + e.a.length, 0), timed = f => { const t = Date.now(), r = f(); assert.ok(Date.now() - t < 1000, 'finished in well under a second: ' + (Date.now() - t) + ' ms'); return r; };
  // five roll ups of 10 repeats each, T4 into T3, T3 into T2 ...: refused by validate (the repeat counts multiply) and, if a model file skipped it, by the size check while applying
  const roll = Array.from({ length: 5 }, (_, i) => ({ id: 'r' + i, n: 'R' + i, kind: 'rollup', parent: 't' + (4 - i), kids: ['t' + (5 - i)], rep: 10 }));
  { const M = chain(); M.dn = roll; assert.match(m.validate(M), /repeat/, 'the combined repeat factor is refused'); }
  { const M = chain(); M.dn = roll.slice(0, 3); assert.match(m.validate(M), /too large|repeat/, 'T4 -> T3 -> T2 -> T1 would make 5000 columns in a table');
    const X = clone(M); const out = timed(() => DN.applyReport(X)); assert.ok(out.some(x => x.reason === 'size'), JSON.stringify(out)); assert.ok(X.e.every(e => e.a.length <= DN.MAX_COLS_TABLE), 'no table passed the limit'); assert.ok(cols(X) < 3000); }
  { const M = chain(); M.dn = roll.slice(0, 2); assert.strictEqual(m.validate(M), null, 'two repeats of 10 are fine'); const Z = apply(M, ...M.dn.map(({ id, n, ...r }) => r)); assert.strictEqual(tab(Z, 'T3').a.length, 559, 'T3 absorbed T4, which had absorbed T5, each repeated 10 times'); assert.strictEqual(new Set(Z.e.flatMap(e => e.a.map(a => a.id))).size, Z.e.reduce((n, e) => n + e.a.length, 0), 'every column id is its own'); }
  // a self-referencing chain: every mapping splits the first part of the previous one into 50 more; the next one needs the table the last made
  { const M = model(); let t = 'c11'; M.dn = []; for (let i = 0; i < 100; i++) { M.dn.push({ id: 'h' + i, n: 'H' + i, kind: 'hsplit', t, parts: Array.from({ length: 50 }, (_, k) => ({ tn: 'x' + i + '_' + k, en: 'Chi11' })) }); t += '-s1'; }
    assert.ok(m.validate(M), 'too many parts together'); const X = clone(M); const out = timed(() => DN.applyReport(X)); assert.ok(out.length > 0 && X.e.length <= DN.MAX_TABLES, 'tables stay within the limit: ' + X.e.length); assert.ok(out.some(x => x.reason === 'size'));
    const Y = clone(M); Y.dn = Y.dn.map((r, i) => i ? { ...r, t: 'c11-s1' } : r); timed(() => DN.applyReport(Y)); assert.ok(Y.e.length <= DN.MAX_TABLES); }
  { const M = model(); M.dn = [{ id: 'a', n: 'A', kind: 'rolldown', parent: 'p11', kids: ['p11'] }, { id: 'b', n: 'B', kind: 'rollup', parent: 'c11', kids: ['c11', 'c11'], rep: 3 }, { id: 'c', n: 'C', kind: 'merge', tabs: ['ma', 'ma'], base: 'ma', tn: 'x', en: 'y' }];
    assert.strictEqual(m.validate(M), null); const X = clone(M); assert.deepStrictEqual(timed(() => DN.applyTo(X)), ['a', 'b', 'c'], 'a mapping of a table onto itself does not apply'); assert.strictEqual(X.e.length, M.e.length); }
  // thousands of columns: a table that is already past the limit is not mapped; a model past the model limit is refused before any work
  { const M = model(); const big = M.e.find(e => e.id === 'c11'); for (let i = 0; i < 5000; i++) big.a.push({ id: 'big' + i, n: 'b' + i, t: 'CHAR(10)', pk: false });
    M.dn = [{ id: 'a', n: 'A', kind: 'rollup', parent: 'p11', kids: ['c11'], rep: 50 }]; assert.match(m.validate(M), /too large/); const X = clone(M); assert.deepStrictEqual(timed(() => DN.applyReport(X)), [{ id: 'a', reason: 'size' }]); assert.strictEqual(X.e.length, M.e.length, 'nothing was done');
    M.dn = [{ id: 'a', n: 'A', kind: 'hsplit', t: 'c11', parts: [{ tn: 'a', en: 'a' }, { tn: 'b', en: 'b' }] }]; assert.match(m.validate(M), /too large/); }
  { const M = model(); for (let i = 0; i < 60; i++) { const e = E('w' + i, 'W' + i); for (let k = 0; k < 1000; k++) e.a.push({ id: `w${i}c${k}`, n: 'c' + k, t: 'CHAR(10)', pk: false }); M.e.push(e); }
    M.dn = [{ id: 'a', n: 'A', kind: 'colmap', col: 'cncn_val', to: 'or' }]; const X = clone(M); assert.deepStrictEqual(timed(() => DN.applyReport(X)), [{ id: 'a', reason: 'size' }]); assert.ok(m.validate(M)); assert.ok(d.sql({ ...M, dn: [] }, 'postgres').length > 0, 'without mappings the big model still exports'); assert.ok(timed(() => d.sql(M, 'postgres')).length > 0, 'a refused mapping never stops the export'); }
  // many columns with the same name: names are found in linear time
  { const M = model(); const c = M.e.find(e => e.id === 'c11'); for (let i = 0; i < 900; i++) c.a.push({ id: 'same' + i, n: 'c11_val', t: 'CHAR(10)', pk: false });
    const X = clone(M); X.dn = [{ id: 'a', n: 'A', kind: 'rollup', parent: 'p11', kids: ['c11'], rep: 1 }]; timed(() => DN.applyTo(X)); assert.strictEqual(new Set(X.e.find(e => e.id === 'p11').a.map(a => a.n.toLowerCase())).size, 902, 'every column has its own name'); }
}
// the sandboxed macro window loads ddl.js, which uses denormalize.js: it must load it too (and main.js must allow the file), or no macro runs at all
{ const fs = require('fs'), r = f => fs.readFileSync(require('path').join(__dirname, '..', f), 'utf8'), host = r('automation-host.html'); assert.ok(host.indexOf('denormalize.js') > host.indexOf('model.js') && host.indexOf('denormalize.js') < host.indexOf('ddl.js'), 'automation-host.html'); assert.ok(/MACRO_URLS = new Set\([^)]*'denormalize.js'/.test(r('main.js')), 'main.js allows it'); }
console.log('denormalize.test.js ok');
