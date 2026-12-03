// run: node test/compare-logical.test.js — comparing LOGICAL models: rows, resolutions, merging into the current model and into a copy of the target file's model.
const assert = require('assert');
const CMP = require('../compare.js'), MD = require('../model.js'), GLO = require('../glossary.js');
const { sample, clone, att, find } = require('./fixtures');
const props = new Set([...CMP.defaultProps(CMP.CMP_LOGICAL), 'dict.domain', 'dict.default', 'dict.rule', 'dict.refval', 'dict.att']);
const cmp = (cur, tgt, o) => CMP.compareLogical(cur, tgt, { props, ...o });
const resolve = (rows, v) => { for (const r of rows) { const l = CMP.resolutions(r); if (l.includes(v)) CMP.setResolution(rows, r.id, v); else if (v === 'toCurrent' && l.includes('delCurrent') && r.side === 'cur') r.res = 'delCurrent'; else if (v === 'toTarget' && l.includes('delTarget')) r.res = 'delTarget'; } };

const A = sample();                                  // the TARGET
const B = clone(A);                                  // the CURRENT model, edited
find(B, 'cust').d = 'The customer';                  // entity definition
att(B, 'cust', 'Email').d = 'mail';                  // attribute definition
att(B, 'cust', 'Email').t = 'VARCHAR(300)';          // attribute datatype
MD.delAttr(B, att(B, 'cust', 'Active').id);          // an attribute only the target has
B.e.push({ id: 'zz', n: 'Extra', x: 1, y: 1, a: [{ id: 'zza', n: 'Id', t: 'INTEGER', pk: true, d: 'the key' }], d: 'extra entity', note: 'a note' }); // an entity only the current model has
MD.addRel(B, 'zz', 'prod', {});                      // ... and a relationship from it
MD.delRel(B, A.r.find(r => r.p === 'cust' && r.c === 'ord').id); // a relationship only the target has
find(B, 'ord').n = 'Purchase';                       // a renamed entity: matched by its id
B.domains = [{ id: 'dm1', n: 'Money', t: 'DECIMAL(10,2)', d: 'amounts' }]; A.defaults = [{ id: 'df1', n: 'Zero', x: '0' }]; // dictionary objects on one side each
assert.strictEqual(MD.validate(B), null); assert.strictEqual(MD.validate(A), null);

// ---- the rows: tree order, direction-free keys, every row Ignore, the resolutions offered
{
  const { rows } = cmp(B, A), ids = rows.map(r => r.id);
  assert.ok(rows.every(r => r.res === 'ignore'), 'every row starts as Ignore');
  const at = id => rows.find(r => r.id === id) || assert.fail(id + ' in ' + ids);
  assert.deepStrictEqual([at('E|Customer').side, at('E|Extra').side, at('E|Purchase').side], ['both', 'cur', 'both']);
  assert.deepStrictEqual(CMP.resolutions(at('E|Extra')), ['ignore', 'delCurrent', 'toTarget'], 'an entity only in the current model');
  assert.deepStrictEqual(CMP.resolutions(at('A|E|Customer|Active')), ['ignore', 'toCurrent', 'delTarget'], 'an attribute only in the target');
  assert.strictEqual(at('A|E|Customer|Active').cur, '') ; assert.strictEqual(at('A|E|Customer|Active').tgt, 'Active');
  assert.ok(at('P|E|Customer|tbl.definition').cur === 'Definition: The customer' && at('P|E|Customer|tbl.definition').tgt.startsWith('Definition: A person'), 'a property row is "Label: value"');
  assert.strictEqual(at('P|E|Purchase|tbl.entname').tgt, 'Entity Name: Customer Order');
  assert.ok(at('R|Customer-Customer Order') && at('R|Customer-Customer Order').side === 'tgt', 'a relationship only in the target, under its child entity');
  assert.strictEqual(at('R|Customer-Customer Order').parent, 'E|Purchase');
  assert.ok(at('R|Extra-Product').side === 'cur' && at('D|domain|Money').side === 'cur' && at('D|default|Zero').side === 'tgt', 'dictionary rows');
  // the tree order: an entity, its properties, then Attributes, then Relationships
  const iC = ids.indexOf('E|Customer'); assert.ok(iC < ids.indexOf('P|E|Customer|tbl.definition') && ids.indexOf('P|E|Customer|tbl.definition') < ids.indexOf('A|E|Customer|Email'));
    // a child follows its parent
  CMP.setResolution(rows, 'E|Product', 'toTarget'); assert.strictEqual(at('R|Extra-Product').res, 'toTarget', 'the relationship is a child of its child entity'); assert.strictEqual(at('E|Extra').res, 'toTarget', 'and brings the one-sided entity it needs');
  // items without operations (an entity whose children differ) are not applied
  assert.deepStrictEqual(CMP.chosen(rows).target.map(i => i.ops.length > 0), CMP.chosen(rows).target.map(() => true));
}

// ---- Merge into Current: the open model follows the target; a second comparison finds nothing
{
  const { rows } = cmp(B, A); resolve(rows, 'toCurrent'); rows.forEach(r => { if (r.side === 'cur') r.res = 'delCurrent'; });
  const C = clone(B), w = CMP.applyLogical(C, CMP.chosen(rows).current, {});
  assert.strictEqual(MD.validate(C), null, String(MD.validate(C))); assert.deepStrictEqual(w, []);
  assert.deepStrictEqual(cmp(C, A).rows, [], 'nothing left to merge');
  assert.ok(!C.e.some(e => e.n === 'Extra') && find(C, 'ord').n === 'Customer Order' && att(C, 'cust', 'Active') && !(C.domains || []).length, 'deleted, renamed, added back, dictionary follows');
  assert.ok(C.defaults.some(d => d.n === 'Zero'));
  const ord = find(C, 'ord'); assert.ok(ord.a.some(a => a.fk && a.n === 'Customer_Id') && ord.a.some(a => a.n === 'Id' && a.pk && !a.fk), 'the relationship is back, the child keeps its own key column');
}
// ---- Merge into Target: a COPY of the target file's model follows the current one, the checks run, the original is untouched
{
  const { rows } = cmp(B, A); resolve(rows, 'toTarget');
  const before = JSON.stringify(A), r = CMP.mergeIntoFile(A, null, CMP.chosen(rows).target, null, { validate: MD.validate, sync: GLO.sync, apply: (X, its) => CMP.applyLogical(X, its, {}) });
  assert.ok(!r.error, r.error); assert.strictEqual(JSON.stringify(A), before, 'the loaded file model is not changed');
  assert.deepStrictEqual(cmp(B, r.model).rows, [], 'after Merge into Target the two models compare equal');
  assert.ok(r.model.e.some(e => e.n === 'Extra' && e.d === 'extra entity') && r.model.domains.some(d => d.n === 'Money') && !(r.model.defaults || []).some(d => d.n === 'Zero'), r.warnings.join());
  // a result that fails the model's own checks is refused
  const bad = CMP.mergeIntoFile(A, null, CMP.chosen(rows).target, null, { validate: () => 'broken', sync: GLO.sync, apply: (X, its) => CMP.applyLogical(X, its, {}) }); assert.ok(/invalid target model \(broken\)/.test(bad.error));
}
// ---- Set All to Merge into Target then Merge into Current of the other half: independent rows
{
  const { rows } = cmp(B, A); CMP.setResolution(rows, 'P|E|Customer|tbl.definition', 'toCurrent'); CMP.setResolution(rows, 'P|A|E|Customer|Email|col.datatype', 'toTarget');
  const { current, target } = CMP.chosen(rows); assert.strictEqual(current.length, 1); assert.strictEqual(target.length, 1);
  const C = clone(B); CMP.applyLogical(C, current, {}); assert.strictEqual(find(C, 'cust').d, A.e.find(e => e.id === 'cust').d); assert.strictEqual(att(C, 'cust', 'Email').t, 'VARCHAR(300)');
  const T = clone(A); CMP.applyLogical(T, target, {}); assert.strictEqual(att(T, 'cust', 'Email').t, 'VARCHAR(300)');
}

// ---- the property switches: an unticked property is not compared; a parent clears its children
{
  const some = new Set(props); some.delete('tbl.definition'); some.delete('col.datatype');
  const ids = CMP.compareLogical(B, A, { props: some }).rows.map(r => r.id);
  assert.ok(!ids.includes('P|E|Customer|tbl.definition') && !ids.some(i => /col\.datatype/.test(i)) && ids.includes('P|A|E|Customer|Email|col.definition'));
  assert.ok(CMP.defaultProps(CMP.CMP_LOGICAL).has('rel.card') && !CMP.defaultProps(CMP.CMP_LOGICAL).has('dict.domain'), 'the dictionary node is off by default');
  assert.deepStrictEqual(CMP.compareLogical(B, A, { props: new Set() }).rows.filter(r => r.side === 'both'), [], 'nothing compared, nothing in common to report');
}
// ---- Ignore case; Force Match of an entity and of an attribute; the selection of objects
{
  const X = clone(A), Y = clone(A); find(Y, 'cust').n = 'CUSTOMER'; find(Y, 'cust').id = 'other'; // another id, another case: only the name can pair them
  const strict = cmp(X, Y), ci = cmp(X, Y, { ignoreCase: true });
  assert.ok(strict.rows.some(r => r.id === 'E|Customer' && r.side === 'cur') && strict.rows.some(r => r.id === 'E|Customer#t' || (r.side === 'tgt' && r.tgt === 'CUSTOMER')), 'case-sensitive names do not match');
  assert.ok(!ci.rows.some(r => r.cls === 'entity' && r.side !== 'both'), 'ignoring case pairs them: ' + ci.rows.map(r => r.id));
  const forced = cmp(X, Y, { forced: [['Customer', 'CUSTOMER']] }); assert.ok(forced.rows.some(r => r.id === 'E|Customer' && r.side === 'both' && r.tgt === 'CUSTOMER'), 'a forced match pairs the two');
  const P = clone(A), em = att(P, 'cust', 'Email'); em.n = 'Mail'; em.id = 'mailid';
  const loose = cmp(A, P), fa = cmp(A, P, { forcedA: [['Customer', 'Email', 'Mail']] });
  assert.ok(loose.rows.some(r => r.kind === 'add-attr') && loose.rows.some(r => r.kind === 'drop-attr'), 'unmatched attributes');
  assert.ok(fa.rows.some(r => r.kind === 'attr' && r.cur === 'Email' && r.tgt === 'Mail') && !fa.rows.some(r => r.kind === 'add-attr'), 'a forced attribute match');
  const sel = cmp(B, A, { selCur: new Set(['Customer']), selTgt: new Set(['Customer']) }); assert.ok(sel.rows.every(r => /Customer/.test(r.id) || r.cls === 'dict'), 'only the selected entities are compared: ' + sel.rows.map(r => r.id));
  const all = cmp(A, clone(A), { all: true }); assert.ok(all.rows.filter(r => r.cls === 'entity').length === A.e.length && all.rows.every(r => r.same), 'Show only differences off lists every entity'); // and every attribute under it (the tree lists them all)
  assert.ok(all.rows.filter(r => r.cls === 'attr' && r.grp === 'Attributes').length === A.e.reduce((n, e) => n + e.a.filter(a => !a.fk).length, 0), 'every non-key-borrowed attribute is listed');
  const side = [cmp(A, B), cmp(B, A)].map(c => c.rows).find(rs => rs.some(r => r.cls === 'entity' && r.side !== 'both')), gone = side.find(r => r.cls === 'entity' && r.side !== 'both'), one = side.filter(r => r.parent === gone.id);
  for (const g of ['Entity Name: ', 'Logical Only: ', 'Freeze Names: ']) assert.ok(one.some(r => r.kind === 'info' && (r.cur + r.tgt).includes(g)), 'a one-sided entity lists its property rows: ' + g);
  assert.ok(one.some(r => r.grp === 'Attributes') && one.some(r => r.grp === 'Primary Key'), 'a one-sided entity has the Attributes and Primary Key folders');
}

// ---- adding things: Exclude Definitions / Notes; Match Native to Foreign Attribute
{
  const T = clone(A), { rows } = cmp(B, A); CMP.setResolution(rows, 'E|Extra', 'toTarget');
  CMP.applyLogical(T, CMP.chosen(rows).target, { noDefs: true, noNotes: true }); const x = T.e.find(e => e.n === 'Extra');
  assert.ok(x && !x.d && !x.note && !x.a[0].d, 'new objects come over without definitions and notes');
  // Match Native to Foreign Attribute: the child already has a (non-key) column named like the parent's key
  const mini = () => ({ e: [{ id: 'p', n: 'Par', x: 0, y: 0, a: [{ id: 'pa', n: 'PId', t: 'INTEGER', pk: true }] }, { id: 'c', n: 'Chi', x: 0, y: 200, a: [{ id: 'ca', n: 'CId', t: 'INTEGER', pk: true }, { id: 'cn', n: 'PId', t: 'INTEGER' }] }], r: [] });
  const item = { id: 'x', ops: [{ op: 'lAddRel', phase: 70, p: { key: 'p', name: 'Par' }, c: { key: 'c', name: 'Chi' }, rel: { id: 'rr', p: 'p', c: 'c', ident: false, card: '1:N', opt: false, cname: 'par_chi' } }] };
  { const Z = mini(); CMP.applyLogical(Z, [{ ...item, ops: [{ ...item.ops[0], rel: { ...item.ops[0].rel, cfz: true } }] }], {}); assert.strictEqual(Z.r[0].cfz, true, 'a frozen default constraint name travels with its name (it is not typed text)'); }
  { const Z = mini(); CMP.applyLogical(Z, [item], {}); assert.strictEqual(Z.r[0].cfz, undefined, 'a typed name does not'); }
  for (const [opt, how] of [[{}, 'replace'], [{ deleteNative: false }, 'unify'], [{ matchNative: false }, 'role']]) {
    const Z = mini(), w = CMP.applyLogical(Z, [item], opt); assert.strictEqual(MD.validate(Z), null, MD.validate(Z)); assert.deepStrictEqual(w, []);
    const ch = Z.e.find(e => e.id === 'c'), col = ch.a.filter(a => /PId/.test(a.n));
    if (how === 'replace') assert.ok(col.length === 1 && col[0].id === 'cn' && col[0].fk && !col[0].fk.nat, 'the native column becomes the foreign key');
    if (how === 'unify') assert.ok(col.length === 1 && col[0].id === 'cn' && col[0].fk && col[0].fk.nat, 'the native column is unified and stays native');
    if (how === 'role') assert.ok(col.length === 2 && col.some(a => a.id === 'cn' && !a.fk) && col.some(a => a.fk), 'without the option a second column is added: ' + col.map(a => a.n));
    assert.strictEqual(Z.r[0].cname, 'par_chi', 'the relationship carries its own properties over');
  }
  // a native KEY column of the child is never taken over
  const K = mini(); K.e[1].a[1].pk = true; const w2 = CMP.applyLogical(K, [item], {}); assert.ok(K.e[1].a.filter(a => /PId/.test(a.n)).length === 2 && !K.e[1].a.find(a => a.id === 'cn').fk, w2.join());
}

// ---- relationships and attribute properties
{
  const X = clone(A), Y = clone(A), rel = Y.r.find(r => r.p === 'cust' && r.c === 'ord'); rel.bn = 'orders'; rel.vp = 'places'; rel.d = 'who orders'; MD.setRelType(Y, rel.id, 'ident'); // current = Y
  const { rows } = cmp(Y, X); const ids = rows.map(r => r.id.replace(/^P\|R\|[^|]*\|/, 'P:'));
  for (const p of ['rel.bname', 'rel.phrases', 'rel.definition', 'rel.card']) assert.ok(ids.includes('P:' + p), p + ' in ' + ids);
  rows.forEach(r => { if (r.cls === 'prop') CMP.setResolution(rows, r.id, 'toTarget'); });
  const T = clone(X); CMP.applyLogical(T, CMP.chosen(rows).target, {}); assert.strictEqual(MD.validate(T), null, MD.validate(T)); assert.deepStrictEqual(cmp(Y, T).rows, []);
  // domain / nullability / identity / default / freeze: by name and flag
  const D1 = clone(A), D2 = clone(A); D1.domains = D2.domains = [{ id: 'd1', n: 'Money', t: 'DECIMAL(10,2)' }]; att(D1, 'prod', 'Price').dom = 'd1'; att(D2, 'prod', 'Price').nn = true; att(D2, 'prod', 'Sku').def = "'x'"; att(D2, 'prod', 'Sku').frz = true; att(D2, 'prod', 'Sku').ai = true;
  const { rows: r2 } = cmp(D1, D2), labels = r2.filter(r => r.cls === 'prop').map(r => r.cur.split(':')[0]); for (const l of ['Domain', 'Nullability', 'Default Text', 'Freeze Names', 'Identity']) assert.ok(labels.includes(l), l + ' in ' + labels);
  const dom = r2.find(r => r.label === 'Domain'); assert.strictEqual(dom.cur, 'Domain: Money'); CMP.setResolution(r2, dom.id, 'toCurrent'); assert.strictEqual(r2.find(r => r.id === dom.id).res, 'toCurrent');
  const U = clone(D1); CMP.applyLogical(U, CMP.chosen(r2).current, {}); assert.strictEqual(att(U, 'prod', 'Price').dom, undefined, 'the target has no domain here: the binding goes');
}

// ---- data dictionary rows: domains, defaults, rules, reference values, attachments
{
  const X = clone(A), Y = clone(A);
  Y.domains = [{ id: 'd1', n: 'Money', t: 'DECIMAL(10,2)', nn: true }]; X.domains = [{ id: 'd1', n: 'Money', t: 'DECIMAL(12,2)' }];
  Y.rules = [{ id: 'r1', n: 'Positive', x: '> 0' }]; Y.refvals = [{ id: 'v1', n: 'Status', k: 'list', items: [{ v: 'a' }, { v: 'b' }] }];
  Y.atypes = [{ id: 'ty1', n: 'Owner', use: ['Entity / Table'] }]; Y.atts = [{ id: 'a1', ty: 'ty1', n: 'Steward', vt: 'text', v: 'Ann' }];
  const { rows } = cmp(Y, X); const ids = rows.map(r => r.id);
  for (const id of ['D|domain|Money', 'D|rule|Positive', 'D|refval|Status', 'D|att|Steward', 'P|D|domain|Money|t', 'P|D|domain|Money|nn']) assert.ok(ids.includes(id), id + ' in ' + ids);
  assert.ok(rows.find(r => r.id === 'P|D|domain|Money|t').tgt === 'Datatype: DECIMAL(12,2)');
  resolve(rows, 'toTarget'); const T = clone(X), w = CMP.applyLogical(T, CMP.chosen(rows).target, {}); assert.strictEqual(MD.validate(T), null, MD.validate(T)); assert.deepStrictEqual(w, []);
  assert.deepStrictEqual(cmp(Y, T).rows, [], 'dictionary objects converge (the custom property brings its type)'); assert.ok(T.atypes.some(t => t.n === 'Owner'));
  // deleting a domain unbinds its columns, which keep their datatype
  const Z = clone(Y); att(Z, 'prod', 'Price').dom = 'd1'; const rr = cmp(Z, Y.domains ? { ...clone(A), domains: [] } : A); const del = rr.rows.find(r => r.id === 'D|domain|Money'); CMP.setResolution(rr.rows, del.id, 'delCurrent');
  CMP.applyLogical(Z, CMP.chosen(rr.rows).current, {}); assert.ok(!att(Z, 'prod', 'Price').dom && !(Z.domains || []).length);
}

// ---- hostile input: a target model with markup in names stays text in every row and report; the merge keeps it as text
{
  const H = clone(A), evil = '<img src=x onerror=alert(1)>"\'&';
  H.e.push({ id: 'hh', n: evil, x: 1, y: 1, a: [{ id: 'hha', n: evil + 'a', t: 'INTEGER', pk: true }], d: '</script><script>alert(2)</script>' });
  const { rows } = cmp(A, H); const e = rows.find(r => r.tgt === evil); assert.ok(e && e.side === 'tgt', 'the row is plain data');
  const rep = CMP.reportRows(rows); assert.ok(rep.some(r => r[2] === `Entity: ${evil}`) && rep.every(r => typeof r[1] === 'string'));
  CMP.setResolution(rows, e.id, 'toCurrent'); const C = clone(A), w = CMP.applyLogical(C, CMP.chosen(rows).current, {}); assert.strictEqual(MD.validate(C), null, MD.validate(C)); assert.deepStrictEqual(w, []);
  assert.strictEqual(C.e.find(x => x.id === 'hh').n, evil);
  // a text the model refuses (a control character) makes the merge fail the model's checks, never writes it
  const bad = clone(A); bad.e.push({ id: 'cc', n: 'Bad\u0001Name', x: 1, y: 1, a: [{ id: 'cca', n: 'Id', t: 'INTEGER', pk: true }] });
  const r2 = cmp(A, bad); CMP.setResolution(r2.rows, r2.rows.find(r => r.side === 'tgt').id, 'toCurrent'); const D = clone(A); CMP.applyLogical(D, CMP.chosen(r2.rows).current, {}); assert.ok(MD.validate(D), 'the model refuses the name: ' + MD.validate(D));
  const f = CMP.mergeIntoFile(bad, null, [], null, { validate: MD.validate, sync: GLO.sync, apply: (X, its) => CMP.applyLogical(X, its, {}) }); assert.ok(/invalid target model/.test(f.error), 'an already invalid target file is not written');
}

// ---- the physical tree's table-level properties: Entity Name, Notes, Pre-SQL, Post-SQL (both sides from a model)
{
  const ddl = require('../ddl.js'), P1 = clone(A), P2 = clone(A); find(P2, 'cust').note = 'a note'; find(P2, 'cust').pre = 'ANALYZE;'; find(P2, 'cust').n = 'Client'; find(P2, 'cust').frz = true; find(P2, 'cust').st = { ts: 'fast' };
  const S1 = CMP.addModelFacts(P1, ddl.toSchema(P1, 'postgres')), S2 = CMP.addModelFacts(P2, ddl.toSchema(P2, 'postgres')), props = CMP.defaultProps();
  assert.ok(['tbl.entname', 'tbl.note', 'tbl.pre', 'tbl.post', 'tbl.storage', 'tbl.frz'].every(p => props.has(p)));
  const { rows } = CMP.compareModels(S1, S2, 'postgres', { props }), labels = rows.filter(r => r.kind === 'alter-prop').map(r => r.cur.split(':')[0]).sort();
  assert.deepStrictEqual(labels, ['Entity Name', 'Freeze Names', 'Notes', 'Pre-SQL', 'TABLESPACE'], rows.map(r => r.id));
  const note = rows.find(r => r.cur.startsWith('Notes')); assert.ok(note.long && note.raw[1] === 'a note', 'a long text: SQL Difference');
  rows.filter(r => r.kind === 'alter-prop').forEach(r => CMP.setResolution(rows, r.id, 'toCurrent')); const M2 = clone(P1); const w = CMP.applyToModel(M2, CMP.chosen(rows).current, 'postgres'); assert.deepStrictEqual(w, []);
  assert.deepStrictEqual([find(M2, 'cust').note, find(M2, 'cust').pre, find(M2, 'cust').n, find(M2, 'cust').frz, find(M2, 'cust').st.ts], ['a note', 'ANALYZE;', 'Client', true, 'fast']);
  assert.ok(!CMP.modifyScript(CMP.chosen(rows).target, 'postgres', {}).sql.includes('Notes'), 'a model property writes no SQL');
  // a schema from a database or file does not know these properties: no rows
  const S3 = ddl.toSchema(P2, 'postgres'); assert.strictEqual(CMP.compareModels(S1, S3, 'postgres', { props }).rows.filter(r => r.kind === 'alter-prop').length, 0);
}
console.log('compare logical ok');
// ---- a one-sided attribute or relationship lists every property as a child row that follows its Resolution; relationships read `from -> <Parent>`; the report names the missing side
{
  const { rows } = cmp(B, A), at = id => rows.find(r => r.id === id) || assert.fail(id), kids = id => rows.filter(r => r.parent === id);
  const gone = at('A|E|Customer|Active'), props = kids(gone.id);
  assert.deepStrictEqual(props.slice(0, 4).map(r => r.label), ['Attribute Name', 'Logical Rolename', 'Column Name', 'Data Type'], 'the property rows, in order');
  assert.ok(props.length >= 25 && props.every(r => r.info && r.side === 'tgt' && r.a.ops.length === 0 && r.b.ops.length === 0), 'every property is a row, none with an operation of its own');
  assert.deepStrictEqual([props[0].cur, props[0].tgt], ['Attribute Name: ', 'Attribute Name: Active'], 'the missing side keeps the property name with no value');
  CMP.setResolution(rows, gone.id, 'toCurrent'); assert.ok(props.every(r => r.res === 'toCurrent'), 'the property rows take the same Resolution'); assert.strictEqual(CMP.chosen(rows).current.length, 1, 'but only the attribute itself is an operation');
  const rel = rows.find(r => r.kind === 'add-rel'); assert.ok(/^from -> /.test(rel.cur) && /Zz|Extra|Product/.test(rel.cur.replace('from -> ', '')) && kids(rel.id).some(r => r.label === 'Relationship Type'), 'from -> <Parent>, with its properties');
  assert.ok(rows.filter(r => r.cls === 'rel').every(r => /^from -> /.test(r.cur || r.tgt)), 'every relationship row reads from -> <Parent>');
  const rep = CMP.reportRows(rows), g = rep.find(x => x[0] === 'Entity: Customer' || x[2] === 'Entity: Customer');
  assert.ok(rep.some(x => x[0] === 'Attribute: Does Not Exist' || x[2] === 'Attribute: Does Not Exist') && rep.some(x => x[0] === 'Relationship: Does Not Exist' || x[2] === 'Relationship: Does Not Exist') && g, 'the report: `Attribute: Does Not Exist`');
  assert.ok(rep.some(x => x[0] === 'Attribute Name: ' && x[2] === 'Attribute Name: Active'), 'a property of a missing attribute has its name and no value');
  assert.ok(!rows.filter(r => r.cls !== 'prop').some(r => /\(\d+\)|\d+ (difference|object|attribute|relationship)/i.test(`${r.cur} ${r.tgt}`)), 'no counts in the object rows');
}

// ---- Sequence No differences, the effective Table Name of a one-sided entity, the property rows of an equal entity
{
  const P0 = { e: [{ id: 'al', n: 'Alpha', x: 0, y: 0, a: [{ id: 'k', n: 'alpha_id', t: 'INTEGER', pk: true }, { id: 'ts', n: 'a_ts', t: 'TIMESTAMP' }, { id: 'tx', n: 'a_txt', t: 'TEXT' }, { id: 'bt', n: 'a_bit', t: 'CHAR(1)' }] }, { id: 'ga', n: 'Gamma', x: 0, y: 0, a: [{ id: 'g1', n: 'gamma_id', t: 'INTEGER', pk: true }] }], r: [] };
  const Q = clone(P0); Q.e = [Q.e[0]]; Q.e[0].a.splice(2, 0, { id: 'nw', n: 'a_new', t: 'CHAR(10)' }); // the other model: a_new after a_ts, Gamma missing
  const { rows } = cmp(P0, Q), seq = rows.filter(r => r.label === 'Sequence No' && r.kind === 'alter-prop');
  assert.deepStrictEqual(seq.map(r => `${r.cur}|${r.tgt}`).sort(), ['Sequence No: 3|Sequence No: 4', 'Sequence No: 4|Sequence No: 5'], 'a_txt and a_bit moved: their Sequence No rows list both positions');
  const g = rows.find(r => r.cls === 'prop' && r.label === 'Table Name' && r.parent === 'E|Gamma'); assert.ok(g && g.cur === 'Table Name: Gamma', 'a one-sided entity shows its effective Table Name: ' + (g && g.cur));
  const eq = cmp(Q, clone(Q), { all: true }).rows, kids = eq.filter(r => r.parent === 'E|Alpha');
  assert.deepStrictEqual(kids.filter(r => r.kind === 'info').map(r => r.label), ['Entity Name', 'Table Name', 'Owner Name', 'Definition', 'Note', 'Logical Only', 'Freeze Names'], 'Show only differences off: an equal entity lists its property rows');
  assert.ok(kids.every(r => r.same) && kids.some(r => r.grp === 'Primary Key' && r.cur === 'alpha_id') && kids.some(r => r.grp === 'Attributes'), 'grey rows (no resolution), with the Attributes and Primary Key folders');
}
console.log('compare logical ok');
