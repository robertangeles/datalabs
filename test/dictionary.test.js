// run: node test/dictionary.test.js — Data Dictionary objects, bindings, their DDL, Naming Standards Templates and Name Handling
const assert = require('assert');
const MD = require('../model.js'), D = require('../ddl.js'), X = require('../dictionary.js'), N = require('../namingstd.js'), R = require('../repo.js');
const { clone } = require('./fixtures');
const mk = () => ({ v: 2, e: [{ id: 'c', n: 'Customer', x: 0, y: 0, a: [{ id: 'c1', n: 'Customer Id', t: 'CHAR(10)', pk: true }] }, { id: 'o', n: 'Order', x: 200, y: 0, a: [{ id: 'o1', n: 'Order Id', t: 'CHAR(10)', pk: true }] }], r: [] });
const col = (M, n) => M.e.flatMap(e => e.a).find(a => a.n === n);
const bad = (M, re) => { const p = MD.validate(M); assert.ok(p && re.test(p), `expected ${re}, got ${p}`); };

{ // no default names: an empty name is refused; a domain needs all three names
  const M = mk();
  assert.throws(() => X.add(M, 'default', { n: '  ', x: '1' }), /name is required/);
  assert.throws(() => X.add(M, 'domain', { n: 'Status Code', an: 'Status' }), /Column Name is required/);
  const d = X.add(M, 'domain', { n: 'Status Code', an: 'Status', cn: 'status' }); assert.strictEqual(d.t, 'CHAR(10)', 'the datatype starts as CHAR(10)'); assert.strictEqual(d.rp, undefined, 'Receive Parent Modifications is on by default');
  assert.strictEqual(X.add(M, 'udt', { n: 'U', t: 'INTEGER' }).nn, true, 'a user datatype allows nulls: No by default');
  assert.deepStrictEqual(X.ATT_KINDS.map(x => x[1]), ['Boolean', 'Date', 'External File Path', 'Numeric', 'Text', 'Text List', 'Time'], 'the custom property datatypes');
  assert.strictEqual(X.USAGE.length, 28); assert.deepStrictEqual(X.NODES.map(n => n[1]), ['Custom Properties', 'Security Classification Information', 'Default Values', 'Validation Rules', 'Allowed Values', 'Naming Conventions', 'User Datatypes', 'Domains', 'Reusable Procedural Logic']);
  assert.strictEqual(MD.validate(M), null);
}
{ // security defaults (Generate Default Security Information), re-run adds nothing
  const M = mk(); assert.strictEqual(X.genSecurity(M), 5); assert.strictEqual(X.genSecurity(M), 0);
  const prop = n => M.secprops.find(p => p.n === n);
  assert.deepStrictEqual(prop('Privacy Level').opts, ['NA', 'Internal Use Only', 'Regulated Customer Info', 'Highly Confidential']); assert.strictEqual(prop('Privacy Level').def, 'NA');
  assert.strictEqual(prop('Compliance Mapping').opts.length, 16); assert.strictEqual(prop('Compliance Mapping').def, 'None'); assert.deepStrictEqual(prop('Security Impact').opts, ['None', 'Low', 'Moderate', 'High']);
  X.setBound(M, 'secprop', prop('Privacy Level').id, 'attr', 'c1', true); assert.strictEqual(X.valueOf(M, 'secprop', col(M, 'Customer Id').sv[0]), 'NA', 'the bound value starts as the list default');
  assert.strictEqual(MD.validate(M), null); assert.throws(() => X.setBound(M, 'secprop', prop('Privacy Level').id, 'rel', 'x', true));
}
{ // attachments: the value is the attachment's own until overridden; the type's usage limits where it binds
  const M = mk(), t = X.add(M, 'atype', { n: 'Data Owner' }), a = X.add(M, 'att', { ty: t.id, n: 'Owner Name', vt: 'text', v: 'Jane Doe' });
  X.setBound(M, 'att', a.id, 'attr', 'c1', true); assert.strictEqual(X.valueOf(M, 'att', col(M, 'Customer Id').ab[0]), 'Jane Doe');
  col(M, 'Customer Id').ab[0].v = 'Bo'; assert.strictEqual(X.valueOf(M, 'att', col(M, 'Customer Id').ab[0]), 'Bo');
  X.edit(M, 'atype', t.id, { use: ['Entity / Table'] }); assert.throws(() => X.setBound(M, 'att', a.id, 'attr', 'o1', true), /cannot be bound/); X.setBound(M, 'att', a.id, 'entity', 'o', true);
  assert.deepStrictEqual(X.bindingsOf(M, 'att', a.id).map(b => b.cls + ':' + b.id), ['entity:o'], 'only the classes the type allows are listed');
  assert.strictEqual(MD.validate(M), null); M.e[0].a[0].ab = [{ id: 'nope' }]; bad(M, /custom property bindings/);
  const M2 = mk(); const t2 = X.add(M2, 'atype', { n: 'T' }), a2 = X.add(M2, 'att', { ty: t2.id, n: 'A' }); X.setBound(M2, 'att', a2.id, 'attr', 'c1', true); X.del(M2, 'atype', t2.id); assert.strictEqual(M2.e[0].a[0].ab, undefined, 'deleting a type removes its custom properties and their bindings'); assert.strictEqual(M2.atts, undefined);
}
const full = () => { // the full setup
  const M = mk(), df = X.add(M, 'default', { n: 'DefActive', x: "'A'" }), z = X.add(M, 'default', { n: 'Def Zero', x: '0' }), pr = X.add(M, 'rule', { n: 'PosRule', x: '@var > 0' }), sr = X.add(M, 'rule', { n: 'Status Rule', x: "@var IN ('A','I')" });
  const u = X.add(M, 'udt', { n: 'MoneyAmt', t: 'DECIMAL(12,2)', df: z.id, ru: pr.id }), dom = X.add(M, 'domain', { n: 'StatusDom', an: 'Status', cn: 'Status', t: 'CHAR(1)', df: df.id, ru: sr.id });
  const rv = X.add(M, 'refval', { n: 'Status Values', k: 'list', items: [{ v: 'A', d: 'Active' }] });
  M.e[0].a.push({ id: 'a2', n: 'Def Col', t: 'CHAR(1)', df: df.id }, { id: 'a3', n: 'Rule Col', t: 'INTEGER', ru: pr.id }, { id: 'a4', n: 'Amt', t: 'CHAR(1)', udt: u.id }, { id: 'a5', n: 'Status', t: 'CHAR(1)', dom: dom.id }, { id: 'a6', n: 'Stat', t: 'CHAR(1)', rv: rv.id });
  return { M, df, z, pr, sr, u, dom, rv };
};
{ // colFacts: own value > bound > domain > user datatype; @var is the column; reference values write nothing
  const { M, df, z, pr } = full();
  assert.deepStrictEqual(X.colFacts(M, col(M, 'Def Col')), { def: "'A'", defFrom: 'own', defBinding: df.id });
  assert.deepStrictEqual(X.colFacts(M, col(M, 'Amt')), { def: '0', defFrom: 'udt', defBinding: z.id, rule: '@var > 0', ruleFrom: 'udt', ruleBinding: pr.id });
  assert.strictEqual(X.colFacts(M, col(M, 'Status')).defFrom, 'domain'); col(M, 'Status').def = '9'; assert.strictEqual(X.colFacts(M, col(M, 'Status')).def, '9', 'a column override beats the domain');
  assert.strictEqual(X.ruleSql('UPPER(@var) in (\'Y\',\'N\')', 'au_id'), "UPPER(au_id) in ('Y','N')");
  assert.strictEqual(MD.validate(M), null); M.rules[0].x = 'x; DROP TABLE y'; bad(M, /unsafe SQL/);
}
{ // DDL: inline DEFAULT before NOT NULL, inline unnamed CHECK under the column, reference values nothing, SQL Server CREATE TYPE first and the column typed by it
  const { M } = full();
  const my = D.sql(M, 'mysql');
  assert.match(my, /`Def Col` {6}CHAR\(1\) {11}DEFAULT 'A',/); assert.match(my, /`Rule Col` {5}INT {15}\n {19}CHECK \(`Rule Col` > 0\),/); assert.match(my, /Amt {12}DECIMAL\(12, 2\) {4}DEFAULT 0 NOT NULL\n {19}CHECK \(Amt > 0\),/); assert.match(my, /Status {9}CHAR\(1\) {11}DEFAULT 'A' \n {19}CHECK \(Status IN \('A','I'\)\),/);
  assert.match(my, /Stat {11}CHAR\(1\),/, 'a bound allowed value writes nothing'); assert.ok(!/CREATE TYPE/.test(my), 'only SQL Server has user datatypes');
  const ms = D.sql(M, 'sqlserver'); assert.match(ms, /CREATE TYPE MoneyAmt FROM decimal\(12,2\) NOT NULL\ngo\n/); assert.ok(ms.indexOf('CREATE TYPE') < ms.indexOf('CREATE TABLE')); assert.match(ms, /Amt {12}MoneyAmt {4}DEFAULT 0 NOT NULL\n {19}CHECK \(Amt > 0\),/); assert.match(ms, /\[Def Col\] {6}char\(1\) {5}DEFAULT 'A' NULL,/);
  assert.match(D.sql(M, 'postgres'), /CHECK \("?Amt"? > 0\)/);
  assert.strictEqual(D.toSchema(M, 'mysql').tables[0].columns.find(c => c.name === 'Amt').nullable, false, 'the user datatype supplies NOT NULL');
}
{ // deleting a dictionary object unbinds and the columns keep what it gave
  const { M, df, u, dom } = full(); X.del(M, 'default', df.id);
  assert.strictEqual(col(M, 'Def Col').df, undefined); assert.strictEqual(M.domains[0].df, undefined);
  X.del(M, 'udt', u.id); assert.strictEqual(col(M, 'Amt').udt, undefined); assert.strictEqual(col(M, 'Amt').t, 'DECIMAL(12,2)'); assert.strictEqual(col(M, 'Amt').nn, true);
  const d = X.add(M, 'domain', { n: 'DelDom', an: 'Del Attr', cn: 'Del Col', t: 'VARCHAR(30)', nn: true, def: "'x'", d: 'Domain definition text' }); const f = X.add(M, 'folder', { n: 'DomFolder' }); d.fo = f.id; M.e[0].a.push({ id: 'z1', n: 'Del Attr', t: 'CHAR(10)', dom: d.id });
  X.del(M, 'folder', f.id); const z = col(M, 'Del Attr'); assert.deepStrictEqual([z.dom, z.t, z.nn, z.def, z.d], [undefined, 'VARCHAR(30)', true, "'x'", 'Domain definition text']); assert.strictEqual(M.domains.find(x => x.n === 'DelDom'), undefined); assert.strictEqual(MD.validate(M), null);
}
{ // bindings: Binding Information is a projection of the fields on the bound objects; a class-level bind does not apply to objects added later
  const { M, pr } = full();
  assert.deepStrictEqual(X.classesOf(M, 'rule', pr.id), ['attr', 'domain', 'udt']); assert.deepStrictEqual(X.classesOf(M, 'domain', M.domains[0].id), ['attr']);
  X.setBound(M, 'rule', pr.id, 'attr', 'c1', true); assert.strictEqual(col(M, 'Customer Id').ru, pr.id); assert.ok(X.bindingsOf(M, 'rule', pr.id).some(b => b.id === 'c1'));
  M.e[0].a.push({ id: 'n1', n: 'New Col', t: 'INT' }); assert.strictEqual(col(M, 'New Col').ru, undefined);
  X.setBound(M, 'rule', pr.id, 'attr', 'c1', false); assert.strictEqual(col(M, 'Customer Id').ru, undefined);
  X.setBound(M, 'refval', M.refvals[0].id, 'attr', 'n1', true); assert.strictEqual(col(M, 'New Col').rv, M.refvals[0].id);
}
{ // subdomains, Override Controls, nullability
  const M = mk(), p = X.add(M, 'domain', { n: 'P', an: 'p', cn: 'p', t: 'CHAR(1)' }), c = X.add(M, 'domain', { n: 'C', an: 'c', cn: 'c', t: 'CHAR(1)', par: p.id }), c2 = X.add(M, 'domain', { n: 'C2', an: 'c', cn: 'c', t: 'CHAR(5)', par: p.id, rp: false });
  p.t = 'VARCHAR(9)'; X.syncSubdomains(M, p.id, { t: 'CHAR(1)' }); assert.strictEqual(c.t, 'VARCHAR(9)'); assert.strictEqual(c2.t, 'CHAR(5)', 'a child without Receive Parent Modifications keeps its own');
  assert.throws(() => X.moveDomain(M, p.id, { par: c.id }), /under itself/); X.moveDomain(M, c2.id, { par: '' }); assert.strictEqual(c2.par, undefined);
  M.e[0].a.push({ id: 'b1', n: 'B', t: 'INT', dom: p.id, ov: { dt: true }, def: '1' }); p.oc = { dt: 'disallow', def: 'disallow' }; X.applyOverrideControls(M, p.id); assert.deepStrictEqual([col(M, 'B').ov, col(M, 'B').def], [undefined, undefined], 'Disallow removes the overrides');
  p.nn = true; assert.strictEqual(X.applyNullability(M, 'domain', p.id), 1); assert.strictEqual(col(M, 'B').nn, true);
  X.renameDomainNames(M, p.id, { an: 'p2' }); M.e[0].a.push({ id: 'b2', n: 'p2', t: 'INT', dom: p.id }); p.par = 'zz'; bad(M, /bad folder or parent/); delete p.par;
  const t = MD.typeSrc(M, col(M, 'B')); assert.ok(t); const M3 = mk(); X.add(M3, 'domain', { n: 'X', an: 'a', cn: 'c', t: 'INT' }); M3.domains[0].par = M3.domains[0].id; bad(M3, /bad folder or parent|contain themselves/);
}
{ // validation of the new fields
  const M = mk(); M.defaults = [{ id: 'd', n: 'D', x: '1' }]; M.e[0].a[0].df = 'nope'; bad(M, /binding points at something/); M.e[0].a[0].df = 'd'; assert.strictEqual(MD.validate(M), null);
  M.refvals = [{ id: 'r', n: 'R', k: 'diagonal' }]; bad(M, /allowed value/); M.refvals = [{ id: 'r', n: '', k: 'list' }]; bad(M, /refvals/);
  const A = mk(); A.atypes = [{ id: 't', n: 'T', use: [] }]; A.atts = [{ id: 'a', ty: 't', n: 'A', vt: 'blob' }]; bad(A, /atts/);
  const U = mk(); U.udts = [{ id: 'u', n: 'U', t: 'INT); DROP TABLE x; --' }]; bad(U, /unsafe SQL/); const O = mk(); O.e[0].a[0].ov = { dt: false }; bad(O, /override flags/);
  const H = mk(); H.nameHandling = { ent: 'sometimes' }; bad(H, /name handling/); H.nameHandling = { ent: 'complete', nst: 'zz' }; bad(H, /name handling/);
}
{ // persistence: one file per dictionary object, round trip, merge-friendly
  const { M } = full(); X.genSecurity(M); { const t0 = X.add(M, 'atype', { n: 'T' }); X.add(M, 'att', { ty: t0.id, n: 'A' }); } const t = N.newTemplate({ id: 'nt1', n: 'Std' }); M.nsts = [t]; M.nameHandling = { ent: 'complete', nst: 'nt1' }; M.e[0].nt = 'nt1'; M.e[0].frz = true;
  const files = R.toFiles(M); for (const k of ['defaults', 'rules', 'udts', 'refvals', 'atypes', 'atts', 'sectypes', 'secprops', 'nsts']) assert.ok([...files.keys()].some(f => f.startsWith(k + '/')), k + ' has its own files');
  const back = R.fromFiles(files).model; assert.deepStrictEqual(Object.keys(back.nsts[0]).sort(), Object.keys(t).sort()); assert.deepStrictEqual(back.defaults.map(d => d.n).sort(), M.defaults.map(d => d.n).sort()); assert.strictEqual(back.nameHandling.nst, 'nt1'); assert.strictEqual(D.sql(back, 'mysql'), D.sql(M, 'mysql'), 'the DDL is the same after a round trip');
  assert.strictEqual(R.describe('udts/ab12.json').kind, 'user datatype');
}
{ // old models still open and export the same: a model with none of the new fields is unchanged
  const { sample } = require('./fixtures'), S = sample(); assert.strictEqual(MD.validate(S), null); const before = D.sql(S, 'postgres'); S.domains = [{ id: 'dm', n: 'Em', t: 'VARCHAR(120)', nn: true, def: "'x'" }]; S.e[0].a[0].dom; assert.strictEqual(D.sql(clone(S), 'postgres').includes("DEFAULT 'x'"), false); assert.ok(before);
}

// ---- receive parent modifications only for unchanged properties, duplicate names, paste, translation, case shift
{
  const M = mk(), p = X.add(M, 'domain', { n: 'D1', an: 'a', cn: 'c', t: 'CHAR(10)' }), c = X.add(M, 'domain', { n: 'D2', an: 'a', cn: 'c', t: 'CHAR(5)', par: p.id }), g = X.add(M, 'domain', { n: 'D3', an: 'a', cn: 'c', t: 'CHAR(5)', par: c.id });
  const was = JSON.parse(JSON.stringify(p)); p.t = 'CHAR(30)'; X.syncSubdomains(M, p.id, was); assert.strictEqual(c.t, 'CHAR(5)', 'a child that changed the property keeps it'); assert.strictEqual(g.t, 'CHAR(5)');
  const M2 = mk(), p2 = X.add(M2, 'domain', { n: 'D1', an: 'a', cn: 'c', t: 'CHAR(10)' }), c2 = X.add(M2, 'domain', { n: 'D2', an: 'a', cn: 'c', t: 'CHAR(10)', par: p2.id, nn: true }), g2 = X.add(M2, 'domain', { n: 'D3', an: 'a', cn: 'c', t: 'CHAR(10)', par: c2.id });
  const w2 = JSON.parse(JSON.stringify(p2)); p2.t = 'CHAR(30)'; X.syncSubdomains(M2, p2.id, w2); assert.deepStrictEqual([c2.t, g2.t, c2.nn], ['CHAR(30)', 'CHAR(30)', true], 'unchanged properties follow, down the tree; other properties stay');
}
{ // duplicate names: ignoring case, across folders, the other kinds the same
  const M = mk(), f = X.add(M, 'folder', { n: 'F1' }); X.add(M, 'domain', { n: 'D1', an: 'a', cn: 'c', fo: f.id });
  assert.throws(() => X.add(M, 'domain', { n: 'd1', an: 'a', cn: 'c' }), /Duplicate Name/); X.add(M, 'default', { n: 'X1', x: '1' }); assert.throws(() => X.add(M, 'default', { n: 'x1', x: '2' }), /Duplicate Name/);
  const o = X.add(M, 'default', { n: 'Y1', x: '1' }); assert.throws(() => X.edit(M, 'default', o.id, { n: 'x1' }), /Duplicate Name/); assert.doesNotThrow(() => X.edit(M, 'default', o.id, { n: 'y1' }), 'its own name in another case is not a duplicate');
}
{ // copy / paste: the subtree comes along, into the target; pasted on a domain it becomes its child
  const M = mk(), F1 = X.add(M, 'folder', { n: 'F1' }), F2 = X.add(M, 'folder', { n: 'F2' }), d1 = X.add(M, 'domain', { n: 'D1', an: 'a', cn: 'c', fo: F1.id }), d2 = X.add(M, 'domain', { n: 'D2', an: 'a', cn: 'c', fo: F1.id, par: d1.id });
  const r = X.paste(M, { kind: 'domain', id: d1.id }, 'folder', F2.id), kid = M.domains.find(d => d.par === r.id);
  assert.deepStrictEqual([r.n, r.fo, r.par, kid.n, kid.fo], ['D1_1', F2.id, undefined, 'D2_1', F2.id], 'D1_1 inside F2 with D2_1 under it'); assert.strictEqual(M.domains.length, 4);
  const s = X.paste(M, { kind: 'domain', id: d1.id }, 'domain', d1.id); assert.deepStrictEqual([s.n, s.par], ['D1_2', d1.id], 'on its own domain: a child'); assert.strictEqual(M.domains.filter(d => d.par === s.id).length, 1, 'pasting on itself copies the subtree once');
  const top = X.paste(M, { kind: 'domain', id: d2.id }, 'node', 'domains'); assert.strictEqual(top.par, undefined); assert.strictEqual(top.fo, undefined);
  assert.strictEqual(X.pasteTarget(M, { kind: 'domain', id: d1.id }, 'node', 'defaults'), null, 'a domain cannot be pasted on the Defaults folder'); assert.strictEqual(X.pasteTarget(M, null, 'node', 'domains'), null);
  const fo = X.paste(M, { kind: 'folder', id: F1.id }, 'node', 'domains'); assert.strictEqual(fo.n, 'F1_1'); assert.ok(M.domains.some(d => d.fo === fo.id && d.n.startsWith('D1_')));
  const st = X.add(M, 'sectype', { n: 'ST1' }); X.add(M, 'secprop', { ty: st.id, n: 'P1' }); const sc = X.paste(M, { kind: 'sectype', id: st.id }, 'node', 'security'); assert.strictEqual(sc.n, 'ST1_1'); assert.strictEqual(M.secprops.filter(x => x.ty === sc.id).length, 1); assert.deepStrictEqual(M.secprops.filter(x => x.ty === sc.id).map(x => [x.n, 'keep' in x]), [['P1', false]], 'the property inside a pasted type keeps its name');
  const df = X.add(M, 'default', { n: 'Def', x: '1' }); assert.strictEqual(X.paste(M, { kind: 'default', id: df.id }, 'default', df.id).n, 'Def_1'); assert.strictEqual(MD.validate(M), null);
}
{ // Illegal words, the Prime / Qualifier / Class order and Max Length (CUST_NBR for "Foo Customer Order Number")
  const t = N.newTemplate({ abbr: [{ l: 'Customer', p: 'CUST', prime: true, pri: 'primary' }, { l: 'Order', p: 'ORD', cls: true, pri: 'primary' }, { l: 'Number', p: 'NBR', pri: 'primary' }, { l: 'Foo', p: '', illegal: true, pri: 'primary' }] }); t.physical.Table.max = 8; t.physical.Table.case = 'UPPER'; t.psep = { mode: 'char', ch: '_' }; t.physical.Column.case = 'UPPER';
  assert.strictEqual(N.translate(t, 'Foo Customer Order Number', 'l2p', 'Table'), 'CUST_NBR'); assert.strictEqual(N.translate(t, 'Foo Number', 'l2p', 'Column'), 'NBR'); assert.strictEqual(N.translate(t, 'Customer Order', 'l2p', 'Table'), 'CUST_ORD'); assert.strictEqual(N.translate(t, 'Customer Number', 'l2p', 'Column'), 'CUST_NBR');
  assert.strictEqual(N.translate(t, 'Order Customer', 'l2p', 'Column'), 'CUST_ORD', 'Prime first, Class last'); assert.strictEqual(N.translate(t, 'Foo', 'l2p', 'Column'), 'FOO', 'a name of only Illegal words is kept');
}
{ // Case Shift
  assert.strictEqual(N.caseShift({}, 'abc Def'), 'abc Def'); assert.strictEqual(N.caseShift({ opt: { caseShift: 'upper' } }, 'abc Def'), 'ABC DEF'); assert.strictEqual(N.caseShift({ opt: { caseShift: 'lower' } }, 'abc Def'), 'abc def');
  const M = mk(); M.opt = { caseShift: 'upper' }; assert.strictEqual(MD.validate(M), null); M.opt = { caseShift: 'x' }; bad(M, /bad model options/);
}

// ---- Naming Standards Templates
const std = () => { const t = N.newTemplate({ id: 'nt', n: 'Std NST', abbr: [{ l: 'Customer', p: 'CUST', pri: 'primary' }, { l: 'Order', p: 'ORD', pri: 'primary' }] }); t.physical.Table = { ...t.physical.Table, case: 'UPPER', pre: 'TB_' }; t.physical.Column.case = 'UPPER'; t.psep = { mode: 'char', ch: ' _' }; return t; };
{
  const t = N.newTemplate(); assert.strictEqual(t.n, '', 'no default name'); assert.deepStrictEqual(Object.keys(t.logical), ['Entity', 'Attribute', 'View', 'Key', 'Relationship']); assert.deepStrictEqual(Object.keys(t.physical), ['Table', 'Column', 'View', 'Index', 'Foreign Key']);
  assert.deepStrictEqual([t.logical.Entity.max, t.logical.Attribute.max, t.physical.Table.max, t.physical.Column.max], [65, 128, 65, 128]); assert.deepStrictEqual(N.CASES, ['none', 'UPPER', 'lower', 'UpperCamel', 'lowerCamel']); assert.strictEqual(N.SPECIAL, '?.,()-=+!@');
  assert.deepStrictEqual(N.newAbbr(), { l: '', p: '', prime: false, qual: false, cls: false, illegal: false, pri: 'primary' });
  const s = std(); assert.strictEqual(N.translate(s, 'Order', 'l2p', 'Table'), 'TB_ORD'); assert.strictEqual(N.translate(s, 'Customer', 'l2p', 'Table'), 'TB_CUST'); assert.strictEqual(N.translate(s, 'Customer Id', 'l2p', 'Column'), 'CUST _ID', 'the separator is the literal string'); assert.strictEqual(N.translate(s, 'Status', 'l2p', 'Column'), 'STATUS');
  // the case table of the help: from CUSTOMER ADDRESS CODE
  // (the default template's single space is kept: `Customer Id` -> `CUST Id`)
  const c = k => N.translate(N.newTemplate({ psep: { mode: 'char', ch: '' }, physical: { Table: { case: k } } }), 'CUSTOMER ADDRESS CODE', 'l2p', 'Table'); assert.deepStrictEqual(['none', 'UpperCamel', 'lowerCamel'].map(c), ['CUSTOMERADDRESSCODE', 'CustomerAddressCode', 'customerAddressCode']);
  assert.strictEqual(N.translate(N.newTemplate({ physical: { Table: { case: 'none' } } }), 'CUSTOMER ADDRESS CODE', 'l2p', 'Table'), 'CUSTOMER ADDRESS CODE', 'the default single-space separator is kept');
  assert.strictEqual(N.translate(N.newTemplate({ physical: { Table: { case: 'UPPER' } } }), 'Customer', 'l2p', 'Table'), 'CUSTOMER'); assert.strictEqual(N.translate(N.newTemplate({ physical: { Table: { case: 'lower' } } }), 'Customer', 'l2p', 'Table'), 'customer');
  const ab = [{ l: 'Customer Number', p: 'CustNum', pri: 'primary' }]; assert.strictEqual(N.translate(N.newTemplate({ abbr: ab }), 'Customer Number', 'l2p', 'Table'), 'CustNum', 'a phrase maps to one abbreviation'); const ill = [{ l: 'Foo', p: 'F', illegal: true }]; assert.strictEqual(N.translate(N.newTemplate({ abbr: ill }), 'Foo', 'l2p', 'Table'), 'Foo');
  const pri = [{ l: 'a', p: 'X', pri: 'primary' }, { l: 'b', p: 'X', pri: 'primary' }]; N.setPriority(pri, pri[1], 'primary'); assert.deepStrictEqual(pri.map(x => x.pri), ['secondary', 'primary'], 'one Primary per physical name');
  assert.strictEqual(N.translate(N.newTemplate({ abbr: [{ l: 'Customer', p: 'CUST', pri: 'primary' }, { l: 'Client', p: 'CUST', pri: 'secondary' }] }), 'CUST', 'p2l', 'Entity'), 'Customer', 'physical to logical uses the Primary');
}
{ // the Utility: logical -> physical writes Table/Column names and keeps the logical names
  const M = mk(), s = std(); M.nsts = [s]; M.e[0].a.push({ id: 'c2', n: 'Status', t: 'CHAR(1)' });
  const rows = N.plan(M, { tpl: 'nt', source: 'logical' }); assert.deepStrictEqual(rows.filter(r => r.kind === 'Entity').map(r => r.out), ['TB_CUST', 'TB_ORD']);
  assert.strictEqual(N.run(M, rows, { source: 'logical' }), 5); assert.deepStrictEqual([M.e[0].n, M.e[0].pn, col(M, 'Customer Id').n, col(M, 'Customer Id').pn, col(M, 'Status').pn], ['Customer', 'TB_CUST', 'Customer Id', 'CUST _ID', 'STATUS']);
  assert.match(D.sql(M, 'mysql'), /CREATE TABLE TB_CUST\(/); assert.strictEqual(N.run(M, N.plan(M, { tpl: 'nt', source: 'logical' }), { source: 'logical' }), 0, 'running it again changes nothing');
  M.e[1].frz = true; const f = N.plan(M, { tpl: 'nt', source: 'logical' }).find(r => r.id === 'o'); assert.strictEqual(f.skipped, true, 'Freeze Names keeps an object out');
  M.e[1].frz = false; const b = mk(); b.nsts = [std(), { ...std(), id: 'other', n: 'Other' }]; b.e[0].nt = 'other'; b.e[0].a.push({ id: 'k', n: 'Kid', t: 'INT' }); b.e[0].a[0].nt = undefined;
  assert.strictEqual(N.effective(b, b.e[0].a[1], b.e[0], b.nsts[0]).id, 'other', 'a column uses its entity\'s template'); b.nameHandling = { childNst: false }; assert.strictEqual(N.effective(b, b.e[0].a[1], b.e[0], b.nsts[0]).id, 'nt', 'unless the option is off'); b.e[0].a[1].nt = 'other'; assert.strictEqual(N.effective(b, b.e[0].a[1], b.e[0], b.nsts[0]).id, 'other', 'or its own binding');
  assert.strictEqual(N.plan(mk(), {}).every(r => r.skipped), true, 'no template, nothing translated');
}
{ // Name Handling (defaults and the three modes)
  assert.deepStrictEqual(N.NH_DEFAULT, { ent: 'partial', attr: 'none', pent: 'none', pattr: 'none', logicalEdit: false, unify: false, autoTranslate: false, childNst: true });
  const e = { n: 'Buyer', pn: 'cust_tbl' }; N.entityRenamed({}, e, 'Customer'); assert.strictEqual(e.pn, 'cust_tbl', 'partial: a typed-over table name stays');
  const f = { n: 'Buyer' }; N.entityRenamed({}, f, 'Customer'); assert.strictEqual(f.pn, undefined, 'partial: the table name follows');
  const g = { n: 'Buyer', pn: 'cust_tbl' }; N.entityRenamed({ nameHandling: { ent: 'complete' } }, g, 'Customer'); assert.strictEqual(g.pn, undefined, 'complete: always the entity name');
  const h = { n: 'Buyer' }; N.entityRenamed({ nameHandling: { ent: 'none' } }, h, 'Customer'); assert.strictEqual(h.pn, 'Customer', 'none: the table keeps its name');
}
{ // hostile user datatypes, defaults and rules never change the script's structure (all 8 dialects)
  const hostile = ['x"; DROP TABLE y; --', "x'; DROP TABLE y; --", 'x*/ DROP TABLE y; /*', 'x] ; DROP TABLE y; [', 'x`; DROP TABLE y; `'];
  const model = n => { const M = mk(); const u = X.add(M, 'udt', { n, t: 'DECIMAL(12,2)' }); M.e[0].a.push({ id: 'h1', n: 'Amt', t: 'CHAR(1)', udt: u.id }); return M; };
  for (const d of D.DIALECTS) {
    const plain = D.sql(model('U1'), d);
    for (const n of hostile) {
      const M = model(n); assert.strictEqual(MD.validate(M), null); const out = D.sql(M, d), q = D.quoteName(d, D.fold(d, D.physName(n)), {});
      const ws = t => t.replace(/ +/g, ' '); assert.strictEqual(ws(out.split(q).join('U1')), ws(plain), `${d}: the hostile name ${n} changes nothing but the (quoted) name`);
      if (d === 'sqlserver') assert.ok(out.includes(`CREATE TYPE ${q} FROM`) && out.split('\n').some(l => /^\s*Amt\s/.test(l) && l.includes(q)), 'the type name is quoted in CREATE TYPE and in the column');
    }
    for (const [f, v] of [['def', "1); DROP TABLE y; --"], ['rt', '@var > 0; DROP TABLE y'], ['def', "'a\nGO\nDROP TABLE y'"], ['rt', '@var */ DROP']]) {
      const M = model('U1'); M.udts[0][f] = v; assert.ok(MD.validate(M), `${d}: ${f} ${v} is refused by validate`); assert.throws(() => D.sql(M, d), /Refusing to export|unknown/, `${d}: ${f} is blocked from the export`);
    }
    const nl = model('U1'); nl.udts[0].n = 'a\nb; DROP TABLE y'; assert.ok(MD.validate(nl)); assert.throws(() => D.sql(nl, d), /Refusing to export/, 'a newline in a name blocks the export');
    for (const [k, v] of [['defaults', "1); DROP TABLE y; --"], ['rules', '@var > 0; DROP TABLE y']]) { const M = mk(); const o = X.add(M, k === 'rules' ? 'rule' : 'default', { n: 'H', x: v }); M.e[0].a[0][k === 'rules' ? 'ru' : 'df'] = o.id; assert.ok(MD.validate(M)); assert.throws(() => D.sql(M, d), /Refusing to export/); }
  }
  const U = mk(); X.add(U, 'udt', { n: 'U', t: 'INT' }); U.udts[0].def = '1'; assert.match(MD.validate(U), /unknown field/);
}
{ // the word space, the Utility's Freeze column, Name Synchronization, a domain dropped on an entity, Comments on dictionary objects
  const t = N.newTemplate({ abbr: [{ l: 'Customer', p: 'CUST', pri: 'primary' }] });
  assert.strictEqual(N.translate(t, 'Customer Id', 'l2p', 'Column'), 'CUST Id', 'the default single-space separator is kept'); assert.strictEqual(N.translate(t, 'Cust', 'l2p', 'Column'), 'Cust');
  assert.strictEqual(N.translate(t, 'CUST Id', 'p2l', 'Attribute'), 'Customer Id', 'physical to logical: case-insensitive match, the word space kept'); assert.strictEqual(N.translate(t, 'CUST_INFO', 'p2l', 'Entity'), 'CUST_INFO', 'an underscore is no separator in the default template'); assert.strictEqual(N.translate(t, 'PK1', 'p2l', 'Key'), 'PK1');
  const M = mk(); M.nsts = [t]; M.e[0].n = 'Customer'; const frz = new Set([M.e[0].id]);
  const rows = N.plan(M, { tpl: t.id || (t.id = 'nt'), source: 'logical', frz }); assert.strictEqual(rows[0].skipped, true, 'a frozen row is not translated in this run'); assert.ok(rows.filter(r => r.kind === 'Attribute' && r.entity === M.e[0].id).every(r => !r.skipped), 'its attributes still are');
  M.e[0].frz = true; assert.strictEqual(N.plan(M, { tpl: 'nt', source: 'logical', frz: new Set() })[0].skipped, false, 'the dialog\'s Freeze column wins over the stored flag'); assert.strictEqual(N.plan(M, { tpl: 'nt', source: 'logical' })[0].skipped, true, 'without it the object\'s own Freeze Names counts');
}
{ // Name Synchronization: the bound attribute follows the domain's Attribute Name (Partial Sync), not under Never Sync; the column follows when it was the domain's
  const M = mk(), d = X.add(M, 'domain', { n: 'Customer', an: 'Cust', cn: 'cust' }); M.e[0].a.push({ id: 'z', n: 'Cust', t: 'CHAR(10)', dom: d.id, pn: 'cust' }, { id: 'y', n: 'Other', t: 'CHAR(10)', dom: d.id, pn: 'mine' });
  X.renameDomainNames(M, d.id, { an: 'Kust', cn: 'kust' }); assert.deepStrictEqual([col(M, 'Kust').pn, col(M, 'Other').pn], ['kust', 'mine'], 'a column named by hand is left'); assert.strictEqual(col(M, 'Other').n, 'Other', 'an attribute with its own name is left');
  const dd = X.find(M, 'domain', d.id); dd.oc = { an: 'never' }; X.renameDomainNames(M, d.id, { an: 'Zust' }); assert.strictEqual(col(M, 'Kust').n, 'Kust', 'Never Sync leaves it'); assert.strictEqual(MD.validate(M), null);
}
{ // a domain dropped on an entity
  const M = mk(), d = X.add(M, 'domain', { n: 'Customer', an: 'Cust', cn: 'Cust', t: 'CHAR(10)' }), n0 = M.e[0].a.length;
  const a = X.attrFromDomain(M, 'c', d.id); assert.deepStrictEqual([a.n, a.dom, a.pk, M.e[0].a.length], ['Cust', d.id, false, n0 + 1]); assert.strictEqual(X.attrFromDomain(M, 'c', d.id).n, 'Cust_1', 'a repeated drop gets a free name'); assert.strictEqual(MD.validate(M), null);
  d.ab = [{ id: 'att9' }]; const mig = X.attrFromDomain(M, 'c', d.id, true), plain = X.attrFromDomain(M, 'c', d.id);
  assert.deepStrictEqual([mig.ab, plain.ab, mig.ab === d.ab], [[{ id: 'att9' }], undefined, false], 'migrate copies the domain\'s custom property bindings; off leaves the attribute without'); delete d.ab;
  assert.throws(() => X.attrFromDomain(M, 'nope', d.id), /No such/);
}
{ // Comments on dictionary objects round trip (repo.js) and are validated like the entity's
  const M = mk(), df = X.add(M, 'default', { n: 'X1', x: '0' }), dm = X.add(M, 'domain', { n: 'D1', an: 'a', cn: 'c' }), fo = X.add(M, 'folder', { n: 'F1' }), st = X.add(M, 'sectype', { n: 'S1' });
  for (const o of [df, dm, fo, st]) o.cmt = ['First note', '<img src=x onerror=alert(1)>']; assert.strictEqual(MD.validate(M), null);
  const back = R.fromFiles(R.toFiles(M)).model; assert.deepStrictEqual([back.defaults[0].cmt, back.domains[0].cmt, back.dfolders[0].cmt, back.sectypes[0].cmt].map(c => c.length), [2, 2, 2, 2]);
  for (const bad of ['x', [''], [1], ['a\u0000b'], ['x'.repeat(5001)], Array(501).fill('x')]) for (const o of [df, dm, fo, st]) { const keep = o.cmt; o.cmt = bad; assert.match(MD.validate(M), /comments|bad .* entry|unknown/i, JSON.stringify(bad).slice(0, 20)); o.cmt = keep; }
}
{ // Find and Replace Names reaches attachment types and attachments and keeps the dictionary's Duplicate Name rule
  const U = require('../naming-utility.js'), M = mk(), t = X.add(M, 'atype', { n: 'Owner Type' }); X.add(M, 'att', { n: 'Owner Name', ty: t.id }); X.add(M, 'att', { n: 'Steward Name', ty: t.id });
  const spec = { find: 'Owner', replace: 'Steward', ignoreCase: true, wholeWord: true, usages: ['name'] }; assert.deepStrictEqual(U.search(M, spec).rows.map(r => r.kindLabel).sort(), ['Custom Property', 'Custom Property Type']);
  const next = JSON.parse(JSON.stringify(M)); U.apply(next, { ...spec, kinds: ['atype'] }); assert.deepStrictEqual(next.atypes.map(a => a.n), ['Steward Type']); assert.strictEqual(U.check(M, next), null);
  const dup = JSON.parse(JSON.stringify(M)); U.apply(dup, { find: 'Owner', replace: 'Steward', ignoreCase: true, wholeWord: true, usages: ['name'], kinds: ['att'] }); assert.match(U.check(M, dup), /Duplicate Name/);
}
// the Utility's tree has a Keys row for an entity with a primary key: Logical > Entities > entity > Attributes / Keys
{
  const M = { e: [{ id: 'e1', n: 'Customer Order', no: 1, x: 0, y: 0, a: [{ id: 'a1', n: 'Order Id', t: 'CHAR(5)', pk: true }, { id: 'a2', n: 'Note', t: 'CHAR(5)' }] }, { id: 'e2', n: 'Loose', no: 2, x: 0, y: 0, a: [{ id: 'b1', n: 'X', t: 'CHAR(5)' }] }], r: [], nsts: [N.newTemplate({ id: 't', n: 'T', physical: { ...N.newTemplate().physical, Index: { max: 65, case: 'lower', pre: 'ix_', suf: '' } } })] };
  const rows = N.plan(M, { tpl: 't', source: 'logical', frz: new Set() }); assert.deepStrictEqual(rows.map(r => r.kind), ['Entity', 'Attribute', 'Attribute', 'Key', 'Entity', 'Attribute'], 'a key row only for an entity that has a primary key');
  const k = rows.find(r => r.kind === 'Key'); assert.strictEqual(k.src, 'PK1'); assert.strictEqual(k.out, 'ix_pk1', 'the key is translated with the Index row of the template');
  assert.strictEqual(N.run(M, rows, { source: 'logical' }) >= 1 && M.e[0].pkn, 'ix_pk1', 'Run Translation writes the physical key name'); assert.strictEqual(M.e[1].pkn, undefined);
}
console.log('dictionary ok');

// how a domain's name is shown (Options > Data Dictionary > Show data dictionary name)
{
  const DDO = require('../dictionary.js');
  assert.strictEqual(DDO.shown('Cust', { 'dd.show': false, 'dd.fmt': 'dn' }), 'Cust', 'off: the plain name');
  assert.strictEqual(DDO.shown('Cust', { 'dd.show': true, 'dd.fmt': 'no' }), `Cust.${DDO.DICT_NAME}`);
  assert.strictEqual(DDO.shown('Cust', { 'dd.show': true, 'dd.fmt': 'dn' }), `${DDO.DICT_NAME}.Cust`);
}

// the line above a comment
{
  const X2 = require('../dictionary.js'), at = new Date(2026, 10, 19, 23, 5, 9).toISOString();
  assert.strictEqual(X2.stamp({ t: 'x', u: 'HOST\\ann', d: at }), 'HOST\\ann  11/19/2026 23:05:09', 'DOMAIN\\user, two spaces, MM/DD/YYYY HH:MM:SS (24 hour)');
  assert.strictEqual(X2.stamp({ t: 'x', d: new Date(2026, 0, 2, 0, 0, 0).toISOString() }), '01/02/2026 00:00:00', 'no user: the time alone');
  assert.strictEqual(X2.stamp({ t: 'old' }), '', 'a comment saved before the stamp');
  assert.strictEqual(X2.stamp({ t: 'x', u: 'ann', d: 'garbage' }), 'ann');
}
