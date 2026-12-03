// run: node test/sqldiff.test.js — SQL Difference and the Modify Database script: a renamed table, a datatype change, a column added in the middle or at the end, a comment.
const assert = require('assert');
const CMP = require('../compare.js'), m = require('../model.js'), d = require('../ddl.js');
const clone = o => JSON.parse(JSON.stringify(o));
const E = (id, n, cols = []) => ({ id, n, x: 0, y: 0, a: [{ id: id + 'k', n: n + ' Id', t: 'CHAR(10)', pk: true }, ...cols.map(c => ({ id: id + c, n: c, t: 'CHAR(10)', pk: false }))] });
const tgtM = { v: 2, target: 'postgres', e: [E('cu', 'Customer', ['old_col']), E('or', 'Order', ['cn_val']), E('pn', 'ParN'), E('cn', 'ChiN'), E('c11', 'Chi11')], r: [] };
m.addRel(tgtM, 'cu', 'or'); m.addRel(tgtM, 'pn', 'cn', { ident: true }); m.syncFks(tgtM); tgtM.e.find(e => e.id === 'or').d = 'Orders v0';
const curM = clone(tgtM); const ed = (M, id) => M.e.find(e => e.id === id);
ed(curM, 'cu').a = ed(curM, 'cu').a.filter(a => a.n !== 'old_col'); // a dropped column
ed(curM, 'or').a.find(a => a.n === 'cn_val').t = 'REAL'; ed(curM, 'or').d = 'Orders v1'; // datatype change + definition change
ed(curM, 'pn').pn = 'ParN2'; // a renamed table (Table Name only: the entity stays)
ed(curM, 'cn').a.splice(1, 0, { id: 'cncn_val', n: 'cn_val', t: 'CHAR(10)', pk: false }); // a column added in the MIDDLE (between the key and the foreign key)
ed(curM, 'c11').a.push({ id: 'c11v', n: 'c11_val', t: 'CHAR(10)', pk: false }); // a column added at the END
assert.strictEqual(m.validate(curM), null);
const cur = d.toSchema(curM, 'postgres'), tgt = d.toSchema(tgtM, 'postgres'), props = CMP.defaultProps();
const { rows } = CMP.compareModels(cur, tgt, 'postgres', { props });
assert.ok(rows.some(r => r.kind === 'rename-table' && r.cur === 'ParN2' && r.tgt === 'ParN'), 'a renamed table is matched by its entity, not shown as a drop and an add');
rows.forEach(r => { if (CMP.resolutions(r).includes('toTarget')) CMP.setResolution(rows, r.id, 'toTarget'); else if (CMP.resolutions(r).includes('delTarget')) CMP.setResolution(rows, r.id, 'delTarget'); });
const { target } = CMP.chosen(rows), r = CMP.modifyScript(target, 'postgres', { target: tgt, rebuild: true, rand: () => '0e35b70b' }), sql = r.sql, flat = sql.replace(/\s+/g, ' ');
assert.ok(flat.includes('ALTER TABLE "Customer" DROP COLUMN old_col'), sql); // a dropped column
assert.ok(flat.includes('ALTER TABLE ParN2 RENAME TO') || /ALTER TABLE "?ParN"? RENAME TO "?ParN2"?/.test(flat), 'the rename is detected: ' + sql);
assert.ok(/ALTER TABLE "?Chi11"? ADD COLUMN c11_val/.test(flat) && !/Chi11_[0-9a-f]{8}/.test(sql), 'a column at the END of the table is a plain ADD COLUMN, not a rebuild');
// a datatype change and a column in the middle rebuild the table: rename, create, INSERT ... SELECT over the common columns, drop
assert.ok(/ALTER TABLE "Order" RENAME TO "?Order_0e35b70b"?;/.test(flat) && /CREATE TABLE "Order"/.test(sql) && /INSERT INTO "Order"/.test(sql) && /DROP TABLE "?Order_0e35b70b"?;/.test(flat), sql);
assert.ok(/ALTER TABLE "?ChiN"? RENAME TO "?ChiN_0e35b70b"?;/.test(flat), 'a column added in the middle rebuilds the table: ' + sql);
const make = /CREATE TABLE "?ChiN"?\(([^;]*?)\)\s*;/.exec(sql); assert.ok(make, sql); assert.ok(make[1].indexOf('cn_val') > make[1].indexOf('ChiN Id') && make[1].indexOf('cn_val') < make[1].indexOf('ParN Id'), 'the new column sits where the model has it: ' + make[1]);
assert.ok(/INSERT INTO "?ChiN"?\s*\( "ChiN Id", "ParN Id" \)\s*SELECT\s*"ChiN Id", "ParN Id"\s*FROM "?ChiN_0e35b70b"?;/.test(sql), 'only the columns both tables have are copied: ' + sql);
assert.ok(/COMMENT ON TABLE "Order" IS 'Orders v1'/.test(sql), sql);
assert.ok(!/CASCADE CASCADE/.test(sql) && !/RENAME CONSTRAINT/.test(sql), 'no doubled CASCADE and no rename of a dropped constraint');
// the phases keep their order
const heads = ['Drop other constraints', 'Alter tables', 'Rebuild tables', 'Copy data', 'Add constraints', 'Add comments'].map(h => sql.indexOf('-- ' + h)); assert.ok(heads.every(i => i >= 0) && heads.every((i, k) => !k || i > heads[k - 1]), sql);
// without rebuilding, a column in the middle is the plain ADD COLUMN
assert.ok(!/RENAME TO "?ChiN_/.test(CMP.modifyScript(target, 'postgres', { target: tgt, rebuild: false }).sql.replace(/\s+/g, ' ')));

// ---- SQL Difference: the long text of the two sides as lines
{
  const L = CMP.lineDiff('Orders v0\nsame\nonly here', 'Orders v1\nsame');
  assert.deepStrictEqual(L.map(x => x.k + ':' + x.t), ['cur:Orders v0', 'tgt:Orders v1', 'same:same', 'cur:only here']);
  assert.deepStrictEqual(CMP.lineDiff('', '').map(x => x.k), ['same'], 'two empty texts are one same line'); assert.ok(CMP.lineDiff('a', 'a').every(x => x.k === 'same'));
  const big = Array.from({ length: 3000 }, (_, i) => 'line ' + i).join('\n'), t0 = Date.now(); assert.ok(CMP.lineDiff(big, big + '\nx').length > 0 && Date.now() - t0 < 1000, 'a very long text is not diffed line by line (bounded work)');
  assert.ok(CMP.lineDiff('<img src=x onerror=1>', 'b').every(x => typeof x.t === 'string'), 'lines are text: the page escapes them');
}
console.log('sqldiff.test.js ok');
