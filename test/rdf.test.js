// run: node test/rdf.test.js [--write] — Export RDF (Turtle): the two golden files for the same model, byte for byte, then our own choices, then hostile text.
// The golden files are test/golden/rdf/RDF_m3_logical.ttl and ..._skosbox.ttl (CRLF, 307 lines for the first): snapshots of our own export, with dcterms:created fixed
// (2026-11-18T08:01:15Z / 08:01:42Z); --write regenerates them when the output changes on purpose.
const assert = require('assert'), fs = require('fs'), path = require('path');
const m = require('../model.js'), RDF = require('../rdf.js');
const gold = (f, t) => { const p = path.join(__dirname, 'golden', 'rdf', f); if (process.argv.includes('--write')) fs.writeFileSync(p, t, 'latin1'); return fs.readFileSync(p, 'latin1'); };
const BASE = 'https://golden.example/semanticmodel/'; // a typed Base IRI; the app defaults to RDF.DEFAULT_BASE
// The model of test/golden/rdf/m3.sql, built with our own API shapes (not imported from a file).
const A = (id, n, t, o = {}) => ({ id, n, t, ...o });
const model = () => {
  const M = { v: 2, target: 'postgres', views: [], e: [
    { id: 'c', n: 'Customer', x: 80, y: 60, d: 'A person who places orders.', a: [A('c1', 'Id', 'INTEGER', { pk: true }), A('c2', 'Email', 'VARCHAR(100)', { nn: true, d: 'Login e-mail address.' }), A('c3', 'Nickname', 'VARCHAR(50)'), A('c4', 'Birth', 'DATE'), A('c5', 'Balance', 'DECIMAL(12,2)', { nn: true }), A('c6', 'Active', 'BIT')], ak: [{ id: 'k1', n: 'ak1', cols: ['c2'] }] },
    { id: 'o', n: 'Orders', x: 400, y: 60, a: [A('o1', 'OrderId', 'INTEGER', { pk: true }), A('o2', 'CustomerId', 'INTEGER', { nn: true, fk: { rel: 'r1', ref: 'c1', role: 'CustomerId' } }), A('o3', 'Note', 'VARCHAR(200)')] },
    { id: 'l', n: 'OrderLine', x: 720, y: 60, a: [A('l1', 'OrderId', 'INTEGER', { pk: true, fk: { rel: 'r2', ref: 'o1' } }), A('l2', 'LineNo', 'INTEGER', { pk: true }), A('l3', 'Qty', 'INTEGER', { nn: true })] },
  ], r: [{ id: 'r1', p: 'c', c: 'o', ident: false, card: '1:N', opt: false }, { id: 'r2', p: 'o', c: 'l', ident: true, card: '1:N', opt: false }] };
  assert.strictEqual(m.validate(M), null); return M;
};
const when = new Date('2026-11-18T08:01:15Z');
const ours = (M, o = {}) => RDF.turtle(M, { base: BASE, now: when, ...o });

// ---- the plain export: the whole file
{
  const t = ours(model()), g = gold('RDF_m3_logical.ttl', t);
  assert.strictEqual(g.split('\r\n').length, 308, 'the golden: 307 lines and the final break');
  assert.strictEqual(t, g, 'byte for byte: RDF_m3_logical.ttl');
  assert.ok(!/NOT NULL|sh:minCount 0/.test(t), 'no NOT NULL / NULL in the file (nothing records it)');
  assert.ok(/\r\n/.test(t) && !/[^\r]\n/.test(t), 'every line break is CRLF');
}
// ---- the SKOS box ticked
{
  const t = ours(model(), { skos: true, now: new Date('2026-11-18T08:01:42Z') }), g = gold('RDF_m3_logical_skosbox.ttl', t);
  assert.strictEqual(t, g, 'byte for byte: RDF_m3_logical_skosbox.ttl');
  assert.strictEqual((t.match(/externalTermLinkMissing true/g) || []).length, 3 + 12 - 1, 'every entity (3) and every attribute individual (11: the foreign key column has none), nothing else');
  assert.ok(!/externalTermLinkMissing true/.test(ours(model())), 'unticked: no flag');
}
// ---- the default product line and Base IRI are the app's own; the timestamp is UTC, written as in the goldens
{
  const t = RDF.turtle(model(), { now: when }).split('\r\n');
  assert.strictEqual(t[0], '# RDF Turtle export from Archos DataLabs'); assert.strictEqual(t[1], '# Model: Logical');
  assert.ok(t.includes(`@prefix : <${RDF.DEFAULT_BASE}> .`) && !/golden\.example/i.test(t.join('')), 'no golden address unless the person types it');
  assert.ok(t.includes('    dcterms:created "2026-11-18T08:01:15Z"^^xsd:dateTime .'));
  assert.ok(/dcterms:created "\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ"/.test(RDF.turtle(model())), 'no time given: now');
}
// ---- our own choices
{
  const M = model(); M.e[0].a[0].t = 'NUMERIC(8)'; M.e[0].a[1].t = 'VARCHAR(30)'; const t = ours(M);
  assert.ok(/:Customer_Id a owl:DatatypeProperty ;\r\n    rdfs:label "Id" ;\r\n    rdfs:domain :Customer ;\r\n    :sourceAttribute/.test(t), 'a type with no XSD mapping has no rdfs:range');
  assert.ok(!/:Customer rdfs:subClassOf/.test(t), 'and its single key column has no owl:Restriction');
  const K = model(); K.e[0].ak[0].cols = ['c2', 'c3']; const k = ours(K);
  assert.ok(k.includes('sh:message "Alternate key: Email + Nickname must be unique when all present."') && (k.match(/sh:path :Customer_(Email|Nickname) ;\r\n        sh:minCount 1 ;/g) || []).length === 2, 'a composite alternate key: one sh:property per column');
  const N = model(); N.r[0].card = 'N:M'; assert.ok(!/Customer_relatesTo_Orders/.test(ours(N)), 'a non-specific relationship is left out');
  const T = model(); T.r.push({ id: 'r3', p: 'c', c: 'o', ident: false, card: '1:N', opt: false }); assert.strictEqual((ours(T).match(/^:Customer_relatesTo_Orders(_2)? a owl:ObjectProperty/gm) || []).length, 2, 'two relationships between the same entities: the second IRI is numbered');
}
// ---- hostile text: it stays inside its string or its IRI
{
  const M = model(); const bad = 'x" ; <evil> \\ \'\'\' """ \n:injected a owl:Class .'; M.e[0].n = bad; M.e[0].d = bad; M.e[0].a[1].n = bad; M.e[0].a[1].d = bad; M.e[1].a[2].n = "Note'; DROP"; M.e[0].ak[0].n = bad;
  const t = ours(M); const lines = t.split('\r\n');
  assert.ok(!lines.some(l => /^:injected\b|^<evil>/.test(l)), 'no line starts a statement of the hostile text');
  const noText = lines.filter(l => !l.startsWith('# Entity:')).join('\r\n').replace(/"""(?:[^\\]|\\[\s\S])*?"""/g, '""').replace(/"(?:[^"\\]|\\.)*"/g, '""');
  assert.ok(!/<evil>|:injected a|[ ]DROP|\\|'/.test(noText.replace(/'''[\s\S]*?'''/g, '')), 'outside its string or comment line no raw markup, no statement and no quote of the hostile text appears (the IRI parts are %XX)');
  for (const l of lines.filter(l => /^# Entity:/.test(l))) assert.ok(!/[\r\n]/.test(l), 'the comment is one line');
  assert.ok(/^:[A-Za-z0-9_%]+ a owl:Class ;$/m.test(t) && !/^:[^ ]*[ <>"{}|^`\\][^ ]* a /m.test(t), 'every local name holds only letters, digits, _ and %XX');
  assert.ok(t.includes('dcterms:description """x\\" ; <evil> \\\\ \'\'\' \\"\\"\\" \\n:injected a owl:Class ."""'), 'the definition is escaped inside its triple quote');
  // a balanced check: every opening bracket of the file is closed, and the quote count is even once escapes are removed
  const bare = t.replace(/\\./g, '').replace(/'''[\s\S]*?'''/g, ''); assert.strictEqual((bare.match(/"/g) || []).length % 2, 0, 'the quotes pair up'); assert.strictEqual((bare.match(/\[/g) || []).length, (bare.match(/\]/g) || []).length, 'the brackets pair up');
  assert.strictEqual(RDF.enc('a b<é'), 'a%20b%3C%C3%A9'); assert.notStrictEqual(RDF.enc('A B'), RDF.enc('A_B'), 'the encoding cannot make two names one');
  for (const b of ['', 'not an iri', 'https://x/<a>', 'https://x/"a"', 'https://x/a b', 'https://x/\u0001', 'https://x/a\\b', 'javascript']) assert.throws(() => RDF.turtle(model(), { base: b }), /Base IRI/, JSON.stringify(b));
  assert.doesNotThrow(() => RDF.turtle(model(), { base: 'https://example.org/a#' })); assert.ok(RDF.baseOk('urn:x:y'));
}
// ---- an empty model, and a model with no keys
{
  const E = RDF.turtle({ v: 2, e: [], r: [], views: [] }, { now: when }).split('\r\n'); assert.ok(E.includes(':Ontology a owl:Ontology ;') && !E.some(l => /^# Entity:/.test(l)));
  const K = { v: 2, e: [{ id: 'e', n: 'Loose', a: [A('a', 'X', 'INTEGER')] }], r: [], views: [] }; const k = RDF.turtle(K, { now: when }); assert.ok(k.includes(':Loose_X a owl:DatatypeProperty') && !k.includes('sh:NodeShape'), 'no key: no shape');
}
console.log('rdf ok');
