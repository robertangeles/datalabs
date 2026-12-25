// Guide me: every click direction is the Help article's own words, and each check names what is missing.
const assert = require('node:assert/strict'), test = require('node:test');
const { STEPS } = require('../ai-guide.js'), HELP = require('../help.js'), { GUIDES, instructionFor } = require('../ai-payload.js');

test('click directions are exact words of a Help article', () => {
  for (const s of STEPS) {
    assert.ok(s.title && s.why && s.ask && s.click.length, s.title);
    for (const [id, words] of s.click) assert.ok(HELP.byId[id].body.flatMap(b => b[1]).some(text => text.includes(words)), `${id}: ${words}`);
  }
});

test('steps 2 and 6 use the words on the screen', () => {
  const text = n => STEPS[n - 1].click.map(c => c[1]).join('\n');
  assert.doesNotMatch(text(2), /panel/); // the panel under the diagram starts hidden
  assert.match(text(6), /At the Physical level this tab is called \*\*Columns\*\*/);
  assert.match(text(6), /index.*\*\*Keys\*\* tab/);
  assert.doesNotMatch(text(6), /The Attributes tab|Edit Entity/); // Physical has no Attributes tab, and its right-click menu says Edit Table
});

test('no step title brings in the star-schema guide, and the normalising step brings in its own', () => {
  const brief = s => instructionFor('ask', `I am on the step "${s.title}". Look at my model and tell me what to do next.`);
  for (const s of STEPS) assert.ok(!brief(s).includes(GUIDES.dimensional), s.title);
  assert.ok(brief(STEPS[3]).includes(GUIDES.normalisation));
});

test('checks: missing work is named, finished work passes, an empty model fails the first step', () => {
  const [entities, keys, links, facts, defined, physical, last] = STEPS.map(s => s.check);
  const pk = { n: 'Id', t: 'INTEGER', pk: true }, a = { id: 'a', n: 'Customer', a: [] }, b = { id: 'b', n: 'Order', a: [pk] }, M = { e: [], r: [] };
  assert.match(entities(M), /two entities/);
  M.e.push(a, b); assert.equal(entities(M), '');
  assert.match(keys(M), /Customer\./); a.a.push(pk); assert.equal(keys(M), '');
  assert.match(links(M), /Customer, Order/);
  M.r = [{ p: 'a', c: 'b', card: 'N:M' }]; assert.match(links(M), /many-to-many/);
  M.r[0].card = '1:N'; assert.equal(links(M), '');
  b.a = []; assert.match(links(M), /Still no key: Order/); b.a = [pk];
  assert.match(facts(M), /Only a key so far: Customer\./);
  a.a.push({ n: 'Phone 1' }, { n: 'Phone 2' }); assert.match(facts(M), /list: Customer/);
  a.a.pop(); assert.equal(facts(M), '');
  a.d = 'Buys.'; b.d = ' '; assert.match(defined(M), /Order/); b.d = 'A sale.'; assert.equal(defined(M), '');
  assert.match(physical(M, 'physical'), /no data type: Customer/); a.a[1].t = 'VARCHAR';
  assert.match(physical(M, 'logical'), /Physical/); assert.equal(physical(M, 'physical'), '');
  assert.equal(last(M), '');
});
