// run: node test/dtd.test.js: Export File > XML File > Document Type Definition. This golden is for an invented model.
const assert = require('assert');
const X = require('../xsd.js');
const M = { name: 'Orchard', e: [
  { id: 'f', n: 'Farm', a: [{ id: 'f1', n: 'Farm Code', t: 'CHAR(10)', pk: true }, { id: 'f2', n: 'Region' }, { id: 'f3', n: 'Owner Name', nn: true }] },
  { id: 't', n: 'Tree', a: [{ id: 't1', n: 'Tree Id', t: 'INT', pk: true }, { id: 't2', n: 'Farm Code', fk: { rel: 'r1', ref: 'f1' } }] },
  { id: 'x', n: 'Plot Map', a: [] }], r: [{ id: 'r1', p: 'f', c: 't', opt: false }], views: [{ id: 'v', n: 'Hidden View' }] };
const golden = [
  "<?xml version='1.0' ?>", '<!-- Schema DTD extracted from an Archos DataLabs model -->',
  '<!ELEMENT Orchard', '   (Farm', '   |Tree', '   |Plot-Map', ')* >',
  '<!ELEMENT Farm', '   (Farm.Farm-Code', '   ,Farm.Region?', '   ,Farm.Owner-Name', ') >',
  '<!ELEMENT Farm.Farm-Code', '   (#PCDATA) >', '<!ELEMENT Farm.Region', '   (#PCDATA) >', '<!ELEMENT Farm.Owner-Name', '   (#PCDATA) >',
  '<!ELEMENT Tree', '   (Tree.Tree-Id', '   ,Tree.Farm-Code', ') >',
  '<!ELEMENT Tree.Tree-Id', '   (#PCDATA) >', '<!ELEMENT Tree.Farm-Code', '   (#PCDATA) >',
  '<!ELEMENT Plot-Map EMPTY >', ''].join('\r\n');
assert.strictEqual(X.dtd(M), golden, 'one root element, an element per entity, per attribute; ? only on attributes that may be empty; views left out; CRLF');
// a model with no entities, odd characters and repeated names still gives valid element names
assert.strictEqual(X.dtd({ name: '', e: [], r: [] }), "<?xml version='1.0' ?>\r\n<!-- Schema DTD extracted from an Archos DataLabs model -->\r\n<!ELEMENT Logical EMPTY >\r\n");
const odd = X.dtd({ name: '7 Seas', e: [{ id: 'a', n: 'A&B', a: [{ id: '1', n: 'x y' }, { id: '2', n: 'x-y' }, { id: '3', n: '' }] }], r: [] });
assert.ok(odd.includes('<!ELEMENT _7-Seas') && odd.includes('A_B.x-y?') && odd.includes('A_B.x-y_2?') && odd.includes('A_B._?'), odd);
assert.ok(!/[<>&"]/.test(odd.replace(/<[^>]*>/g, '')) && odd.includes('Archos DataLabs model'));
console.log('dtd ok');
