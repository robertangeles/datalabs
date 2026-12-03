// run: node test/compare-wizard.test.js — the Compare and Merge wizard's engine (rows, resolutions, the Modify Database script).
const assert = require('assert');
const { parseDDL } = require('../ddlparse.js'), CMP = require('../compare.js'), R = require('../reverse.js'), m = require('../model.js');
const A = `CREATE TABLE customer (cust_id int4 NOT NULL, cust_name varchar(80) NOT NULL, email varchar(100), CONSTRAINT pk_customer PRIMARY KEY (cust_id));
COMMENT ON TABLE customer IS 'A customer record';
CREATE TABLE cust_order (ord_id int4 NOT NULL, cust_id int4 NOT NULL, ord_dt date DEFAULT CURRENT_DATE, status varchar(10) DEFAULT 'S', ship_dt date,
  CONSTRAINT pk_cust_order PRIMARY KEY (ord_id), CONSTRAINT uq_cust_order UNIQUE (cust_id, ord_dt));
CREATE TABLE order_item (ord_id int4 NOT NULL, line_no int4 NOT NULL, qty int4 NOT NULL DEFAULT 1, CONSTRAINT pk_order_item PRIMARY KEY (ord_id, line_no));
CREATE INDEX ix_order_dt ON cust_order (ord_dt);
CREATE INDEX ix_order_status ON cust_order (status);
ALTER TABLE cust_order ADD CONSTRAINT fk_order_customer FOREIGN KEY (cust_id) REFERENCES customer(cust_id);
ALTER TABLE order_item ADD CONSTRAINT fk_line_order FOREIGN KEY (ord_id) REFERENCES cust_order(ord_id);`; // the TARGET (pg_in2.sql)
const B = `CREATE TABLE customer (cust_id int4 NOT NULL, cust_name varchar(50) NOT NULL, CONSTRAINT pk_customer PRIMARY KEY (cust_id));
COMMENT ON TABLE customer IS 'A customer';
CREATE TABLE cust_order (ord_id int4 NOT NULL, cust_id int4 NOT NULL, ord_dt date DEFAULT CURRENT_DATE, status varchar(10) DEFAULT 'N', total numeric(10,2),
  CONSTRAINT ck_total CHECK (total >= 0), CHECK (status IN ('N','S')), CONSTRAINT pk_cust_order PRIMARY KEY (ord_id), CONSTRAINT uq_cust_order UNIQUE (cust_id, ord_dt));
CREATE TABLE order_line (ord_id int4 NOT NULL, line_no int4 NOT NULL, qty int4 NOT NULL DEFAULT 1, CONSTRAINT pk_order_line PRIMARY KEY (ord_id, line_no));
CREATE INDEX ix_order_dt ON cust_order (ord_dt);
ALTER TABLE cust_order ADD CONSTRAINT fk_order_cust FOREIGN KEY (cust_id) REFERENCES customer(cust_id);
ALTER TABLE order_line ADD CONSTRAINT fk_line_order FOREIGN KEY (ord_id) REFERENCES cust_order(ord_id);`; // the CURRENT model (pg_in.sql)
const cur = parseDDL(B, 'postgres').schema, tgt = parseDDL(A, 'postgres').schema, props = CMP.defaultProps();
const cmp = o => CMP.compareModels(cur, tgt, 'postgres', { props, ...o });

// ---- the default property tree: tables on, views off (page 3)
assert.ok(props.has('col.datatype') && props.has('rel.name') && props.has('tbl.constraints') && !props.has('view'), 'views are off by default');
assert.deepStrictEqual(CMP.CMP_GENERAL.map(([id, , on]) => [id, on]), [['mergeOnlySelected', false], ['matchNative', true], ['deleteNative', true], ['ignoreCase', false], ['ignoreBinding', false]]);

// ---- rows: every row defaults to Ignore; a renamed table is a deletion plus an addition; a constraint-name-only difference is its own row
{
  const { rows } = cmp();
  assert.ok(rows.every(r => r.res === 'ignore'), 'default resolution is Ignore');
  const k = rows.map(r => `${r.kind}:${r.side}:${r.cur || '-'}|${r.tgt || '-'}`).join('\n');
  for (const frag of ['add-table:cur:order_line|-', 'drop-table:tgt:-|order_item', 'rename-constraint:both:fk_order_cust: (cust_id) → customer(cust_id)|fk_order_customer', 'drop-index:tgt:-|ix_order_status (status)', 'add-column:cur:total numeric(10,2)|-', 'drop-column:tgt:-|ship_dt date', 'drop-column:tgt:-|email varchar(100)']) assert.ok(k.includes(frag), frag + '\n' + k);
  assert.ok(rows.some(r => r.kind === 'add-check' && r.side === 'cur' && /ck_total/.test(r.cur)), 'a CHECK only in the current model');
  assert.ok(rows.some(r => r.kind === 'alter-comment' && r.cur === 'A customer' && r.tgt === 'A customer record'), 'a definition change');
  const del = rows.find(r => r.kind === 'drop-table'); assert.deepStrictEqual(CMP.resolutions(del), ['ignore', 'toCurrent', 'delTarget']);
  const add = rows.find(r => r.kind === 'add-table'); assert.deepStrictEqual(CMP.resolutions(add), ['ignore', 'delCurrent', 'toTarget']);
  assert.deepStrictEqual(CMP.resolutions(rows.find(r => r.kind === 'rename-constraint')), ['ignore', 'toTarget', 'toCurrent']);
  // a child follows its parent; an unresolved parent keeps its children out of the script
  const ch = rows.find(r => r.parent && r.kind === 'add-fk'); assert.ok(ch, 'the foreign key of the new table is a child of the new table'); CMP.setResolution(rows, add.id, 'toTarget'); assert.strictEqual(ch.res, 'toTarget');
}

// ---- merge into target: the script phases, in order
{
  const { rows } = cmp(); rows.forEach(r => { if (CMP.resolutions(r).includes('toTarget')) CMP.setResolution(rows, r.id, 'toTarget'); else if (CMP.resolutions(r).includes('delTarget')) CMP.setResolution(rows, r.id, 'delTarget'); });
  const { target } = CMP.chosen(rows), r = CMP.modifyScript(target, 'postgres', { target: tgt, rebuild: true, rand: () => '71974aa6' }), sql = r.sql;
  const at = s => { const i = sql.indexOf(s); assert.ok(i >= 0, s + '\n' + sql); return i; };
  const heads = ['-- Drop foreign keys', '-- Drop other constraints', '-- Alter tables', '-- Rebuild tables', '-- Copy data', '-- Add constraints', '-- Add foreign keys', '-- Add comments'].map(at);
  assert.deepStrictEqual(heads, [...heads].sort((a, b) => a - b), 'the phases are in order\n' + sql);
  assert.ok(sql.includes('DROP INDEX ix_order_status;') && sql.includes('ALTER COLUMN status SET DEFAULT \'N\'') && sql.includes('ADD COLUMN total numeric(10,2)') && sql.includes('DROP COLUMN ship_dt'), sql);
  // the rebuild path: renamed with _<8 hex>, new table, rows copied over the common columns, old copy dropped, keys dropped before and added after
  assert.ok(sql.includes('ALTER TABLE customer RENAME TO customer_71974aa6;') && /CREATE TABLE customer\(\n\s+cust_id\s+int4\s+NOT NULL,\n\s+cust_name\s+varchar\(50\)\s+NOT NULL\n\)/.test(sql), sql);
  assert.ok(/INSERT INTO customer\n\( cust_id, cust_name \)\nSELECT\ncust_id, cust_name\nFROM customer_71974aa6;/.test(sql) && at('DROP TABLE customer_71974aa6;') > at('INSERT INTO customer'), sql);
  assert.ok(sql.includes('ALTER TABLE cust_order DROP CONSTRAINT fk_order_customer;') && sql.includes('ALTER TABLE customer DROP CONSTRAINT IF EXISTS pk_customer CASCADE;') && sql.includes('ALTER TABLE customer ADD CONSTRAINT pk_customer PRIMARY KEY (cust_id);'), sql);
  // Renaming an FK that has just been dropped is invalid SQL: the FK is re-added under its new name instead
  assert.ok(!/RENAME CONSTRAINT/.test(sql) && sql.includes('ADD CONSTRAINT fk_order_cust FOREIGN KEY (cust_id)') && !/CASCADE CASCADE/.test(sql), sql);
  assert.ok(sql.includes('DROP TABLE order_item;') && sql.includes('CREATE TABLE order_line(') && sql.includes('ALTER TABLE cust_order ADD CONSTRAINT ck_total CHECK (total >= 0);'), sql);
  assert.ok(sql.includes("COMMENT ON TABLE customer IS 'A customer';") && at('COMMENT ON TABLE') > at('-- Add comments'), sql);
  assert.deepStrictEqual(r.manual, []);
  assert.ok(at('DROP TABLE order_item;') > at('ALTER TABLE customer RENAME') && at('CREATE TABLE order_line(') > at('DROP TABLE order_item;'), 'the table phase is by table name: customer, order_item, order_line');
}
// ---- without rebuilding, a datatype change is the plain ALTER COLUMN
{
  const { rows } = cmp(); const r = rows.find(r => r.kind === 'alter-column'); CMP.setResolution(rows, r.id, 'toTarget');
  const sql = CMP.modifyScript(CMP.chosen(rows).target, 'postgres', {}).sql; assert.ok(/ALTER COLUMN cust_name TYPE varchar\(50\)/.test(sql) && !/RENAME TO/.test(sql), sql);
}
// ---- a rename-only constraint difference, alone, renames in place (PostgreSQL) and is recreated where there is no RENAME CONSTRAINT
{
  const only = d => { const { rows } = CMP.compareModels(parseDDL(B, d).schema, parseDDL(A, d).schema, d, { props }); const r = rows.find(x => x.kind === 'rename-constraint'); CMP.setResolution(rows, r.id, 'toTarget'); return CMP.modifyScript(CMP.chosen(rows).target, d, {}).sql; };
  assert.ok(only('postgres').includes('ALTER TABLE cust_order RENAME CONSTRAINT fk_order_customer TO fk_order_cust;'));
  const my = only('mysql'); assert.ok(my.includes('DROP FOREIGN KEY fk_order_customer') && my.includes('ADD CONSTRAINT fk_order_cust FOREIGN KEY'), my);
}
// ---- merge into current: the model follows, and a second comparison finds only what was left on Ignore
{
  const { rows } = cmp(); rows.forEach(r => { if (r.kind === 'add-check') CMP.setResolution(rows, r.id, 'delCurrent'); else if (['rename-constraint', 'alter-comment'].includes(r.kind)) CMP.setResolution(rows, r.id, 'toCurrent'); });
  const M = R.schemaToModel(cur, 'postgres').model, { current } = CMP.chosen(rows); assert.strictEqual(current.length, 4);
  const w = CMP.applyToModel(M, current, 'postgres'); assert.strictEqual(m.validate(M), null, String(m.validate(M)));
  const e = M.e.find(x => x.n === 'cust_order'); assert.ok(!(e.ck || []).some(c => c.n === 'ck_total'), 'Delete from Current removes the CHECK only the current model had');
  assert.strictEqual(M.e.find(x => x.n === 'customer').d, 'A customer record'); assert.ok(M.r.some(r => r.cname === 'fk_order_customer'), 'the constraint name follows the target'); assert.deepStrictEqual(w, []);
}
// ---- forced match: a renamed table is matched by hand and compared column by column
{
  const { rows } = cmp({ forced: [['order_line', 'order_item']] });
  assert.ok(!rows.some(r => r.kind === 'add-table' || r.kind === 'drop-table'), 'matched'); assert.ok(rows.some(r => r.kind === 'rename-table' && r.cur === 'order_line' && r.tgt === 'order_item'));
}
// ---- Ignore case: off by default (names match exactly)
{
  const lower = parseDDL('CREATE TABLE Customer (id int);', 'postgres').schema, up = parseDDL('CREATE TABLE customer (id int);', 'postgres').schema;
  assert.ok(CMP.compareModels(lower, up, 'postgres', { props }).rows.length > 0, 'case differs: not matched');
  assert.strictEqual(CMP.compareModels(lower, up, 'postgres', { props, ignoreCase: true }).rows.length, 0);
}


// ---- a model compared with its own exported script has no differences in any dialect (names, checks and comments round trip; the old comparison could not see them)
{
  const ddl = require('../ddl.js'), { sample } = require('./fixtures');
  const M = sample(); M.e.find(e => e.id === 'prod').ck = [{ id: 'k1', n: 'ck_price', x: '"Price" >= 0' }];
  for (const d of ddl.DIALECTS) {
    const text = ddl.sql(M, d, { comments: true, colComments: true, tableCheck: true }), { rows } = CMP.compareModels(ddl.toSchema(M, d), parseDDL(text, d).schema, d, { props });
    assert.deepStrictEqual(rows.map(r => `${r.kind}:${r.cur}|${r.tgt}`), [], d + ': the model equals its own script');
  }
}
// ---- hostile CHECK conditions and constraint names (the other side is untrusted): refused by checkSchema, and a MANUAL note (never a statement) even if a caller skipped it
{
  const DIALECTS = require('../ddl.js').DIALECTS, evil = ['1=1); DROP TABLE victim; --', "x > 0 */ ; DROP TABLE victim", 'a >\n\n0', '1 = 1; SELECT 1'], names = ['ck\nDROP TABLE victim; --', 'ck */ DROP TABLE victim', 'ck\u0000x'];
  const sch = () => ({ tables: [{ name: 't', columns: [{ name: 'a', type: 'int', nullable: true }], pk: [], uniques: [], fks: [], indexes: [], checks: [] }], views: [], has: { names: true, comments: true, checks: true } });
  for (const x of evil) { const S = sch(); S.tables[0].checks = [{ name: 'c1', x }]; assert.ok(/check/i.test(CMP.checkSchema(S) || ''), 'checkSchema refuses the condition: ' + x); }
  for (const n of names.filter(n => /[\u0000-\u001f]/.test(n))) { const S = sch(); S.tables[0].checks = [{ name: n, x: 'a > 0' }]; assert.ok(/control character/.test(CMP.checkSchema(S) || ''), 'checkSchema refuses the name: ' + JSON.stringify(n)); }
  { const S = sch(); S.tables[0].pre = 'SELECT 1\n\nGO'; assert.ok(/Pre-SQL/.test(CMP.checkSchema(S) || ''), 'raw Pre-SQL text is checked too'); }
  const live = sql => sql.split('\n').filter(l => !l.startsWith('--')).join('\n').replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[(?:[^\]]|\]\])*\]/g, ' '); // statement text with quoted names and literals blanked
  const item = ops => ({ id: 'x', kind: 'x', table: 't', label: 'x', ops });
  for (const d of DIALECTS) {
    for (const x of evil) {
      const ops = [{ phase: 92, op: 'addCheck', table: 't', check: { name: 'c1', x } }, { phase: 92, op: 'createTable', table: { name: 'n', columns: [{ name: 'a', type: 'int', nullable: true }], pk: [], uniques: [], fks: [], indexes: [], checks: [{ name: 'c2', x }] } }];
      for (const r of [CMP.scriptFor([item(ops)], d), CMP.modifyScript([item(ops)], d, {})]) { assert.ok(!/victim|SELECT 1/.test(live(r.sql)), `${d}: ${x}\n${r.sql}`); assert.ok(!/CHECK \(/.test(live(r.sql)) || d === 'sqlite' && false, `${d}: the hostile condition is not written`); assert.ok(r.manual.length >= 2, d); }
    }
    for (const n of names) {
      const ops = [{ phase: 22, op: 'dropCheck', table: 't', check: { name: n, x: 'a > 0' } }, { phase: 66, op: 'renameConstraint', table: 't', from: n, to: 'ok', what: 'ck', check: { name: 'ok', x: 'a > 0' }, fromCheck: { name: n, x: 'a > 0' } },
        { phase: 66, op: 'renameConstraint', table: 't', from: 'ok', to: n, what: 'fk', fk: { name: n, cols: ['a'], refTable: 'p', refCols: ['id'] }, fromFk: { name: 'ok', cols: ['a'], refTable: 'p', refCols: ['id'] } }, { phase: 40, op: 'dropPk', table: 't', name: n, cols: ['a'] }];
      for (const r of [CMP.scriptFor([item(ops)], d), CMP.modifyScript([item(ops)], d, {})]) { assert.ok(!/victim/.test(live(r.sql)) && !/[\u0000]/.test(r.sql), `${d}: ${JSON.stringify(n)}\n${r.sql}`); assert.ok(r.sql.split('\n').every(l => l === '' || /^(--|BEGIN|COMMIT|ALTER|EXEC|DROP|CREATE|go|GO)/.test(l) || /^\s/.test(l)), `${d}: plain statement structure\n${r.sql}`); }
    }
  }
  // a hostile TARGET schema makes the rebuild script refuse everything
  const S = sch(); S.tables[0].checks = [{ name: 'c', x: '1=1); DROP TABLE victim; --' }];
  const r = CMP.modifyScript([item([{ phase: 80, op: 'alterColumn', table: 't', ftable: 't', from: S.tables[0].columns[0], to: S.tables[0].columns[0], changes: { type: true } }])], 'postgres', { target: S, rebuild: true });
  assert.ok(r.manual.length === 1 && !/victim/.test(live(r.sql)), r.sql);
}
// ---- legacy callers (versions panel, page) keep the original behaviour: no comment / check / name comparisons without a property set
assert.ok(!CMP.diffSchemas(tgt, cur, 'postgres').items.some(i => /check|comment|constraint/.test(i.kind)));
// ---- an unnamed CHECK stays unnamed everywhere: imported, and merged into the current model from the target
{ const T = parseDDL("CREATE TABLE t (a int4, s varchar(5), CHECK (s IN ('N','S')));", 'postgres').schema, C = parseDDL('CREATE TABLE t (a int4, s varchar(5));', 'postgres').schema;
  assert.deepStrictEqual(R.schemaToModel(T, 'postgres').model.e[0].ck.map(c => [c.n, c.x]), [['', "s IN ('N','S')"]], 'import: an empty name');
  const { rows } = CMP.compareModels(C, T, 'postgres', { props }), row = rows.find(r => /check/.test(r.kind)); assert.ok(row, 'the unnamed CHECK is a difference'); CMP.setResolution(rows, row.id, 'toCurrent');
  const M = R.schemaToModel(C, 'postgres').model; CMP.applyToModel(M, CMP.chosen(rows).current, 'postgres'); assert.deepStrictEqual(M.e[0].ck.map(c => [c.n, c.x]), [['', "s IN ('N','S')"]], 'Merge into Current: still an empty name'); assert.strictEqual(m.validate(M), null);
  assert.ok(/\n\s+CHECK \(s IN \('N','S'\)\)/.test(require('../ddl.js').sql(M, 'postgres', { tableCheck: true })) && !/CONSTRAINT\s+(unnamed)?\s*CHECK/.test(require('../ddl.js').sql(M, 'postgres', { tableCheck: true })), 'Build Database Script writes it unnamed (needs F1\'s ddl.js)'); }
// ---- what forces a table rebuild: a changed datatype alone does (rename to <name>_<8 hex>, create, copy, drop); a dropped column alone is a plain DROP COLUMN
{ const P = sql => parseDDL(sql, 'postgres').schema, base = P('CREATE TABLE t (a int4 NOT NULL, b varchar(10), c int4);');
  const script = (current, target) => { const r = CMP.compareModels(current, target, 'postgres', { props }); r.rows.forEach(x => { if (CMP.resolutions(x).includes('toTarget')) x.res = 'toTarget'; else if (CMP.resolutions(x).includes('delTarget')) x.res = 'delTarget'; }); return CMP.modifyScript(CMP.chosen(r.rows).target, 'postgres', { target, rebuild: true, rand: () => 'abcdef01' }).sql; };
  const typed = script(P('CREATE TABLE t (a int4 NOT NULL, b varchar(40), c int4);'), base); assert.ok(typed.includes('ALTER TABLE t RENAME TO t_abcdef01;') && typed.includes('DROP TABLE t_abcdef01;'), 'datatype change alone rebuilds: ' + typed);
  const dropped = script(P('CREATE TABLE t (a int4 NOT NULL, b varchar(10));'), base); assert.ok(/ALTER TABLE t\s+DROP COLUMN c;/.test(dropped) && !dropped.includes('_abcdef01'), 'a dropped column alone is a plain DROP COLUMN: ' + dropped); }
// ---- the Report... rows: 3 columns, a table followed by its children, Does Not Exist for the missing side, the resolution text with its arrow
{ const { rows } = cmp(); rows.forEach(r => { r.res = CMP.resolutions(r).includes('toTarget') ? 'toTarget' : 'ignore'; });
  const rr = CMP.reportRows(rows); assert.ok(rr.length === rows.length && rr.every(r => r.length === 3), 'one 3-cell row per result row');
  assert.ok(rr.some(r => /^Table: /.test(r[0]) && /^Table: /.test(r[2])) || rr.some(r => r[0] === 'Does Not Exist' || r[2] === 'Does Not Exist'), 'kinds are prefixed');
  assert.ok(rr.some(r => r[1] === 'Merge into Target -->') && rr.some(r => r[1] === 'Ignore') && rr.some(r => r[2] === 'Does Not Exist') && rr.some(r => r[0] === 'Does Not Exist'), 'resolution text and the missing side');
  const iT = rr.findIndex(r => r[2] === 'Table: order_item'); assert.ok(iT >= 0 && /^Relationship: /.test(rr[iT + 1][2]), 'a table row is followed by its children (its foreign key): ' + iT);
  assert.ok(rr.every(r => !/^Property: /.test(r[0]) && !/^Property: /.test(r[2])), 'every kind has a name');
  assert.strictEqual(CMP.reportRows(rows, r => r.res === 'toTarget').length, rows.filter(r => r.res === 'toTarget').length, 'a filter keeps only the shown rows'); }
// ---- Merge into Target of a model file (the target file is rewritten after "Do you want to save the changes to <file>?"); the safety rails are in compare.js mergeIntoFile / writeTarget
{ const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), D = require('../ddl.js'), GLO = require('../glossary.js'), FX = require('./fixtures.js');
  const sha = t => crypto.createHash('sha256').update(t).digest('hex'), io = { fs, path, sha }, deps = { validate: m.validate, sync: GLO.sync, activatePhysical: m.activatePhysical };
  const vprops = CMP.defaultProps(); vprops.add('view');
  const mutate = (names, pre) => { const T = FX.sample(); T.r = T.r.filter(r => r.card !== 'N:M'); T.r.forEach((r, i) => { r.cname = 'fk_' + i; }); if (pre) pre(T); const C = FX.clone(T); for (const [n, f] of FX.mutations) if (names.includes(n)) f(C); return { T, C }; };
  const toTargetItems = (C, T, d = 'postgres') => { const { rows } = CMP.compareModels(D.toSchema(C, d), D.toSchema(T, d), d, { props: vprops, compareViewSql: true }); for (const r of rows) { const o = CMP.resolutions(r); r.res = o.includes('toTarget') ? 'toTarget' : o.includes('delTarget') ? 'delTarget' : 'ignore'; } return { rows, items: CMP.chosen(rows).target }; };
  // convergence: after Merge into Target, comparing again shows no differences; the loaded file is not touched (the merge works on a copy)
  const all = ['add nullable column', 'drop column', 'rename table (matched by id)', 'add table with FK and index', 'drop table', 'add FK on a new column', 'change type', 'add view', 'drop view', 'drop NOT NULL', 'add index', 'add NOT NULL column with default', 'change default', 'primary key change'];
  for (const names of [...all.map(n => [n]), all]) {
    const { T, C } = mutate(names), before = JSON.stringify(T), { rows, items } = toTargetItems(C, T); assert.ok(rows.length, names + ': there are differences');
    const r = CMP.mergeIntoFile(T, undefined, items, 'postgres', deps); assert.ok(!r.error, names + ': ' + r.error); assert.strictEqual(JSON.stringify(T), before, 'the loaded model is not changed');
    const again = CMP.compareModels(D.toSchema(C, 'postgres'), D.toSchema(r.model, 'postgres'), 'postgres', { props: vprops, compareViewSql: true }).rows;
    assert.deepStrictEqual(again.map(x => `${x.kind}:${x.cur}|${x.tgt}`), [], `${names}: comparing again after the merge shows no differences`);
  }
  // one physical model of a file with several: the chosen one is changed and the file keeps the physical model that was active
  { const { T, C } = mutate(['add nullable column', 'drop column'], T => { T.target = 'postgres'; }); m.addPhysical(T, 'Second', {}); const first = T.physical[0].id, second = T.physical[1].id; m.activatePhysical(T, first); const { items } = toTargetItems(C, T);
    const r = CMP.mergeIntoFile(T, second, items, 'postgres', deps); assert.ok(!r.error, r.error); assert.strictEqual(r.model.pm, first, 'the physical model that was active stays active'); assert.ok(r.model.physical.length === 2);
    assert.ok(r.model.e.some(e => e.a.some(a => a.n === 'Weight')), 'the change is in the file'); }
  // rails: a result the model's own checks reject is refused (nothing is returned to write); a model for another database is refused
  { const { T } = mutate([]), item = { kind: 'add-column', ops: [{ phase: 50, op: 'addColumn', table: 'Customer', col: { name: 'evil', type: 'int4', nullable: true, def: "1); DROP TABLE victim; --" } }] };
    const r = CMP.mergeIntoFile(T, undefined, [item], 'postgres', deps); assert.ok(r.error && !r.model && /invalid|unsafe/i.test(r.error), 'a hostile default: ' + JSON.stringify(r));
    const U = FX.clone(T); U.target = 'mysql'; const q = CMP.mergeIntoFile(U, undefined, [], 'postgres', deps); assert.ok(/another database/.test(q.error), q.error);
    const bad = CMP.mergeIntoFile(T, 'nope', [], 'postgres', deps); assert.ok(/not found/.test(bad.error)); }
  // writeTarget: backup, atomic write, odd paths, read-only, changed on disk, not a file, links (Windows: no double quote in a name, no file modes, symlinks only where the account may make them)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cmp-wt-')), win = process.platform === 'win32', dir = path.join(root, win ? `wéird dir 'q' ;$(x) &#1` : `wéird dir 'q' "x" ;$(x) &#1`); fs.mkdirSync(dir);
  const file = path.join(dir, win ? `a b;c'dé.erm` : `a b;c"d'é.erm`), now = new Date('2026-11-17T10:15:00.123Z'), left = d => fs.readdirSync(d).sort();
  fs.writeFileSync(file, 'OLD', { mode: 0o640 });
  let w = CMP.writeTarget(io, file, 'NEW', { backup: true, expect: sha('OLD'), now }); assert.ok(!w.error, w.error);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), 'NEW'); assert.strictEqual(fs.readFileSync(w.backup, 'utf8'), 'OLD', 'the backup holds the previous text'); assert.ok(/\.20261117-101500-123\.bak$/.test(w.backup), w.backup);
  assert.deepStrictEqual(left(dir), [path.basename(file), path.basename(w.backup)].sort(), 'no temp file is left'); if (!win) assert.strictEqual(fs.statSync(file).mode & 0o777, 0o640, 'the permissions stay');
  // the same second again: a backup is never overwritten, and then the file is not changed either
  const keep = fs.readFileSync(w.backup, 'utf8'); let x = CMP.writeTarget(io, file, 'NEWER', { backup: true, expect: w.sha, now }); assert.ok(/not changed/.test(x.error), x.error); assert.strictEqual(fs.readFileSync(file, 'utf8'), 'NEW'); assert.strictEqual(fs.readFileSync(w.backup, 'utf8'), keep);
  // no backup asked: none is made
  x = CMP.writeTarget(io, file, 'NEWER', { backup: false, expect: w.sha, now: new Date('2026-11-17T10:16:00Z') }); assert.ok(!x.error && x.backup === null && left(dir).length === 2); assert.strictEqual(fs.readFileSync(file, 'utf8'), 'NEWER');
  // changed on disk since it was loaded: refused, says so, nothing written, no backup
  fs.writeFileSync(file, 'EDITED ELSEWHERE'); const n0 = left(dir).length; x = CMP.writeTarget(io, file, 'LOST', { backup: true, expect: sha('NEWER'), now }); assert.ok(/changed on disk since it was loaded/.test(x.error), x.error); assert.strictEqual(fs.readFileSync(file, 'utf8'), 'EDITED ELSEWHERE'); assert.strictEqual(left(dir).length, n0, 'no backup, no temp file');
  // read-only target (not testable as root)
  if (process.getuid && process.getuid() !== 0) {
    fs.chmodSync(file, 0o444); x = CMP.writeTarget(io, file, 'NO', { backup: true, expect: sha('EDITED ELSEWHERE'), now }); assert.ok(/read-only/.test(x.error), x.error); assert.strictEqual(fs.readFileSync(file, 'utf8'), 'EDITED ELSEWHERE'); assert.strictEqual(left(dir).length, n0); fs.chmodSync(file, 0o644);
    fs.chmodSync(dir, 0o555); x = CMP.writeTarget(io, file, 'NO', { backup: true, expect: sha('EDITED ELSEWHERE'), now }); assert.ok(x.error && /not changed|read-only/.test(x.error), 'a read-only folder: ' + x.error); fs.chmodSync(dir, 0o755); assert.strictEqual(fs.readFileSync(file, 'utf8'), 'EDITED ELSEWHERE');
  }
  // a folder, a missing file, a symbolic link (written through: the link stays)
  assert.ok(/not a file/.test(CMP.writeTarget(io, dir, 'x', { expect: '' }).error)); assert.ok(/Cannot read/.test(CMP.writeTarget(io, path.join(dir, 'gone.erm'), 'x', { expect: '' }).error));
  const real = path.join(root, 'real.erm'), link = path.join(root, 'link.erm'); fs.writeFileSync(real, 'R'); let linked = true; try { fs.symlinkSync(real, link); } catch (e) { if (!win || e.code !== 'EPERM') throw e; linked = false; } // (Windows: making a link needs a privilege)
  if (linked) { x = CMP.writeTarget(io, link, 'R2', { backup: true, expect: sha('R'), now }); assert.ok(!x.error, x.error); assert.ok(fs.lstatSync(link).isSymbolicLink() && fs.readFileSync(real, 'utf8') === 'R2' && x.path === fs.realpathSync(real)); }
  fs.rmSync(root, { recursive: true, force: true });
}

// ---- an SQL file's owner: an owned table pairs with the model's owned table; a datatype change keeps the rows (rename, copy, drop), never DROP + CREATE
{
  const ddl = require('../ddl.js'), M = { target: 'postgres', e: [{ id: 'a', n: 'Alpha', sc: 'shop', x: 0, y: 0, a: [{ id: 'a1', n: 'alpha_id', t: 'INTEGER', pk: true }, { id: 'a2', n: 'a_char', t: 'CHAR(20)' }] }, { id: 'b', n: 'Beta', x: 0, y: 0, a: [{ id: 'b1', n: 'beta_id', t: 'INTEGER', pk: true }] }], r: [] };
  const file = 'CREATE TABLE shop."Alpha" (alpha_id integer NOT NULL, a_char char(10), CONSTRAINT "PK1" PRIMARY KEY (alpha_id));\nCREATE TABLE public."Beta" (beta_id integer NOT NULL, CONSTRAINT "PK2" PRIMARY KEY (beta_id));';
  const parsed = parseDDL(file, 'postgres').schema;
  assert.deepStrictEqual(parsed.tables.map(t => t.owner), ['shop', 'public'], 'the parser carries the owner each table was written with');
  const tgt = CMP.ownedSchema(parsed, 'postgres'), cur = ddl.toSchema(M, 'postgres');
  const { rows } = CMP.compareModels(cur, tgt, 'postgres', { props: CMP.defaultProps() });
  assert.ok(!rows.some(r => /table$/.test(r.kind)), 'owned Alpha and default-owner Beta pair with the model tables: ' + rows.map(r => r.kind + ':' + r.cur + '|' + r.tgt).join(' ; '));
  for (const r of rows) CMP.setResolution(rows, r.id, 'toTarget');
  const sql = CMP.modifyScript(CMP.chosen(rows).target, 'postgres', { target: tgt, rebuild: true, rand: () => 'abcd1234' }).sql;
  assert.ok(sql.includes('ALTER TABLE shop."Alpha" RENAME TO') || /ALTER TABLE shop\."Alpha"\s+RENAME TO "?Alpha_abcd1234/.test(sql), sql);
  assert.ok(/INSERT INTO shop\."Alpha"[\s\S]*FROM shop\."Alpha_abcd1234"/.test(sql) && /DROP TABLE shop\."Alpha_abcd1234"/.test(sql) && !/DROP TABLE "?Alpha"?;/.test(sql), 'rows are copied, only the renamed copy is dropped: ' + sql);
  assert.ok(/CREATE TABLE shop\."Alpha"[\s\S]*?WITH \(\n    OIDS=false\n\);/.test(sql), 'the rebuilt table ends WITH (OIDS=false), as a created one does');
}
console.log('compare wizard ok');
require('./compare-logical.test.js'); // the logical comparison's engine tests ride on this one in `npm test`
