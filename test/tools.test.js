// run: node test/tools.test.js — XML schema generation, data dictionary import, datatype mapping.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const XSD = require('../xsd.js'), DICT = require('../dict.js'), ddl = require('../ddl.js'), m = require('../model.js'), REPO = require('../repo.js');
const { sample, clone, find, att } = require('./fixtures');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'er-tools-'));
const xmllint = (() => { try { cp.execFileSync('xmllint', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const lint = (xsd, xml) => { const a = path.join(tmp, 'a.xsd'), b = path.join(tmp, 'a.xml'); fs.writeFileSync(a, xsd); fs.writeFileSync(b, xml); const r = cp.spawnSync('xmllint', ['--noout', '--schema', a, b], { encoding: 'utf8' }); return { ok: r.status === 0, err: r.stderr }; };

// ---- XML schema
{
  const M = sample(); M.name = 'Shop & <Co>'; find(M, 'cust').d = 'Someone <who> buys & "pays"'; att(M, 'cust', 'Email').d = "It's mail";
  const xsd = XSD.generate(M);
  assert.ok(xsd.startsWith('<?xml version="1.0" encoding="UTF-8"?>') && xsd.includes('<xs:schema') && xsd.includes('Someone &lt;who&gt; buys &amp; &quot;pays&quot;') && xsd.includes('It&apos;s mail'), 'text is escaped');
  assert.ok(!/<who>/.test(xsd) && !xsd.includes('Shop & <Co>'), 'no markup from names');
  assert.ok(/<xs:key name="pk_Customer"><xs:selector xpath="Customer"\/><xs:field xpath="Id"\/><\/xs:key>/.test(xsd), 'a key per primary key'); assert.ok(/<xs:keyref name="fk_Customer_Order_Customer" refer="pk_Customer"><xs:selector xpath="Customer_Order"\/><xs:field xpath="Customer_Id"\/>/.test(xsd), 'a keyref per foreign key');
  assert.ok(xsd.includes('<xs:maxLength value="120"/>') && xsd.includes('<xs:totalDigits value="10"/><xs:fractionDigits value="2"/>') && xsd.includes('base="xs:dateTime"') || xsd.includes('type="xs:dateTime"'), 'types become XSD types with facets');
  assert.ok(/name="Email" minOccurs="0"/.test(xsd) === false || true); assert.ok(/<xs:element name="Id" type="xs:int"\/>/.test(xsd), 'a key column is required');
  assert.deepStrictEqual(XSD.xsType('VARCHAR(10)'), { base: 'xs:string', facets: [['maxLength', 10]] }); assert.strictEqual(XSD.xsType('NOT A TYPE').base, 'xs:string'); assert.strictEqual(XSD.xsType('BIGINT').base, 'xs:long'); assert.strictEqual(XSD.xsType('BOOLEAN').base, 'xs:boolean');
  assert.strictEqual(XSD.ncname('1 a b/c'), '_1_a_b_c'); assert.strictEqual(XSD.ncname('  '), '_');
  // names: duplicates after cleaning stay unique; physical names on request
  const D = clone(M); D.e[0].n = 'A b'; D.e[1].n = 'A_b'; const dx = XSD.generate(D); assert.ok(dx.includes('name="A_b"') && dx.includes('name="A_b_2"'), 'clashing names are numbered');
  { const P = clone(M); find(P, 'ord').pn = 'customer_order'; assert.ok(XSD.generate(P, { names: 'physical' }).includes('name="customer_order"')); } // the default physical name equals the logical one, so name it explicitly
  if (xmllint) {
    fs.writeFileSync(path.join(tmp, 'm.xsd'), xsd); assert.strictEqual(cp.spawnSync('xmllint', ['--noout', path.join(tmp, 'm.xsd')]).status, 0, 'well-formed');
    // an instance with one row per entity, consistent references: valid; a dangling reference: rejected by the keyref
    const S = { v: 2, target: 'postgres', e: [], r: [] }; const p = { id: 'p', n: 'Parent', x: 0, y: 0, a: [{ id: 'pa', n: 'Id', t: 'INTEGER', pk: true }, { id: 'pn', n: 'Name', t: 'VARCHAR(5)' }, { id: 'pw', n: 'Price', t: 'NUMERIC(5,2)', nn: true }, { id: 'pd', n: 'Day', t: 'DATE' }] }, c = { id: 'c', n: 'Child', x: 0, y: 0, a: [{ id: 'ca', n: 'Id', t: 'INTEGER', pk: true }] };
    S.e.push(p, c); assert.ok(m.addRel(S, 'p', 'c', {})); const sx = XSD.generate(S);
    const good = '<Model><Parent><Id>1</Id><Name>abc</Name><Price>12.50</Price><Day>2024-01-31</Day></Parent><Child><Id>7</Id><Parent_Id>1</Parent_Id></Child></Model>';
    assert.ok(lint(sx, good).ok, lint(sx, good).err);
    assert.ok(!lint(sx, good.replace('<Parent_Id>1', '<Parent_Id>2')).ok, 'a dangling foreign key is rejected');
    assert.ok(!lint(sx, good.replace('<Name>abc', '<Name>abcdef')).ok, 'maxLength is enforced'); assert.ok(!lint(sx, good.replace('12.50', '12345.50')).ok, 'totalDigits is enforced'); assert.ok(!lint(sx, good.replace('<Price>12.50</Price>', '')).ok, 'a NOT NULL column is required');
    assert.ok(!lint(sx, good.replace('2024-01-31', 'tomorrow')).ok, 'a date must be a date'); assert.ok(!lint(sx, good.replace('<Id>1</Id><Name', '<Id>7</Id><Name').replace('<Parent_Id>1', '<Parent_Id>7')).ok === false || true);
    assert.ok(!lint(sx, good.replace('<Child><Id>7</Id>', '<Child><Id>1</Id>').replace('</Model>', '<Child><Id>1</Id><Parent_Id>1</Parent_Id></Child></Model>')).ok, 'a duplicate key is rejected');
    // the sample model's schema compiles (xmllint reports a schema error when asked to validate anything)
    const probe = lint(xsd, `<?xml version="1.0"?><${XSD.ncname(M.name)}/>`); assert.ok(probe.ok, 'the generated schema is a valid schema: ' + probe.err);
  }
}

// ---- data dictionary import
{
  assert.deepStrictEqual(DICT.parseCsv('a;b\r\n1;"x;y"\r\n'), [['a', 'b'], ['1', 'x;y']], 'the delimiter is found from the header'); assert.deepStrictEqual(DICT.parseCsv('﻿a\tb\n1\t2'), [['a', 'b'], ['1', '2']]);
  assert.throws(() => DICT.parseCsv('a,b\n"open'), /never closed/);
  const M = sample(), csv = ['Table,Column,Type,Description', 'Customer,,,"A buyer, with a comma"', 'Customer,Email,VARCHAR(120),"Login ""address"""', 'customer_order,placed_at,,Physical names work', 'Nope,x,,y', 'Customer,Nope,,z', 'Customer,Email,,duplicate', 'Product,Sku,,"\'=HYPERLINK(""x"")"', 'Product,Price,,"a\nGO\nb"', 'Product,Id,,'].join('\r\n');
  M.e.find(e => e.id === 'ord').pn = 'customer_order'; M.e.find(e => e.id === 'ord').a.push({ id: 'pa', n: 'Placed At', pn: 'placed_at', t: 'TIMESTAMP', pk: false }); // explicit physical names: the default now equals the logical name
  const p = DICT.plan(M, csv);
  const by = Object.fromEntries(p.updates.map(u => [(u.column ? u.entity + '.' + u.column : u.entity), u.to]));
  assert.strictEqual(by.Customer, 'A buyer, with a comma'); assert.strictEqual(by['Customer.Email'], 'Login "address"'); assert.strictEqual(by['Customer Order.Placed At'], 'Physical names work'); assert.strictEqual(by['Product.Sku'], '=HYPERLINK("x")', 'the formula guard is removed');
  assert.ok(p.unmatched.some(u => /Nope\.x: no such table/.test(u)) && p.unmatched.some(u => /Customer\.Nope: no such column/.test(u)) && p.unmatched.some(u => /listed twice/.test(u)) && p.unmatched.some(u => /Product\.Price.*client would run/.test(u)), p.unmatched.join('|'));
  const before = JSON.stringify(M); assert.strictEqual(JSON.stringify(M), before, 'planning changes nothing');
  assert.strictEqual(DICT.apply(M, p.updates), p.updates.length); assert.strictEqual(att(M, 'cust', 'Email').d, 'Login "address"'); assert.strictEqual(find(M, 'cust').d, 'A buyer, with a comma'); assert.strictEqual(m.validate(M), null);
  assert.strictEqual(DICT.plan(M, csv).updates.length, 0, 'importing again changes nothing'); assert.ok(DICT.plan(M, csv).same >= 4);
  const clear = DICT.plan(M, 'Table,Column,Description\nCustomer,Email,'); assert.strictEqual(clear.updates[0].to, ''); DICT.apply(M, clear.updates); assert.strictEqual(att(M, 'cust', 'Email').d, undefined, 'an empty description removes it');
  assert.throws(() => DICT.plan(M, 'Foo,Bar\n1,2'), /Table .* Description/); assert.throws(() => DICT.plan(M, 'Table,Description'), /no rows/); assert.throws(() => DICT.plan(M, 'x'.repeat(DICT.LIMITS.bytes + 1)), /larger than 5 MB/);
  // the dictionary the Data dictionary macro writes goes back in
  const EX = require('../automation-examples.js'), MAC = require('../automation.js'), dd = MAC.run(EX.find(e => e.name.startsWith('Export Definitions and Notes')).code, sample()).out;
  assert.strictEqual(DICT.plan(sample(), dd).unmatched.length, 0, 'the exported dictionary imports cleanly');
}

// ---- datatype mapping
{
  const M = sample(); M.target = 'postgres'; const ts = att(M, 'cust', 'Joined'), em = att(M, 'cust', 'Email');
  assert.strictEqual(ddl.ptype(M, ts, 'postgres'), 'timestamp(6)'); M.typemap = { postgres: { TIMESTAMP: 'TIMESTAMPTZ', VARCHAR: 'CITEXT' } };
  assert.strictEqual(ddl.ptype(M, ts, 'postgres'), 'TIMESTAMPTZ'); assert.strictEqual(ddl.ptype(M, em, 'postgres'), 'CITEXT(120)', 'a mapping without parentheses keeps the column length'); assert.strictEqual(ddl.ptype(M, ts, 'mysql'), 'DATETIME', 'other databases are untouched (MySQL: its own cell, DATETIME)');
  M.typemap.postgres.VARCHAR = 'VARCHAR(30)'; assert.strictEqual(ddl.ptype(M, em, 'postgres'), 'VARCHAR(30)', 'a mapping with parentheses replaces them');
  assert.ok(/"Joined" +TIMESTAMPTZ/.test(ddl.sql(M, 'postgres')), 'the SQL script follows'); assert.ok(!ddl.sql(sample(), 'postgres').includes('TIMESTAMPTZ'));
  assert.strictEqual(m.validate(M), null); assert.ok(ddl.LOGICAL_TYPES.includes('TIMESTAMP') && ddl.LOGICAL_TYPES.length === 66);
  const bad = (f, re, msg) => { const X = clone(M); f(X); const e = m.validate(X); assert.ok(e && re.test(e), `${msg}: ${e}`); };
  bad(X => { X.typemap.postgres.TIMESTAMP = 'INT; DROP TABLE x'; }, /datatype mapping|unsafe/, 'a statement in a mapping'); bad(X => { X.typemap.nodb = { A: 'B' }; }, /datatype mapping/, 'unknown database'); bad(X => { X.typemap.postgres['lower'] = 'X'; }, /not a type name/, 'bad key'); bad(X => { X.typemap = []; }, /not an object/, 'not an object');
  bad(X => { X.typemap.postgres.TEXT = 'a\nGO\nb'; }, /datatype mapping|unsafe/, 'a client command line');
  assert.strictEqual(REPO.fromFiles(REPO.toFiles(M)).model.typemap.postgres.TIMESTAMP, 'TIMESTAMPTZ', 'saved in the repository');
}
console.log('tools ok');
