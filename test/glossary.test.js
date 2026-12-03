// run: node test/glossary.test.js — the business glossary: terms, columns that name them, rename, CSV.
const assert = require('assert');
const G = require('../glossary.js'), m = require('../model.js'), U = require('../usage.js'), REPO = require('../repo.js');
const { sample, clone } = require('./fixtures');

const M = sample(), cust = M.e.find(e => e.id === 'cust'), mail = cust.a.find(a => a.n === 'Email'), prod = M.e.find(e => e.id === 'prod');
mail.gt = 'Email Address'; prod.a[1].gt = 'email address'; prod.a[0].gt = 'Sku Code';
assert.deepStrictEqual(G.undefinedTerms(M).map(u => [u.term, u.uses]), [['Email Address', 2], ['Sku Code', 1]], 'columns naming a term the glossary lacks; case does not matter');
const g = G.add(M, 'Email Address', { abbr: 'email', status: 'approved', steward: 'Ann', cat: 'Contact', syn: ['E-mail', 'Mail'], def: 'Where we write.' });
assert.throws(() => G.add(M, 'email ADDRESS'), /already has "Email Address"/); assert.throws(() => G.add(M, '  '), /needs a name/); assert.throws(() => G.add(M, 'a\nb'), /control/);
assert.deepStrictEqual(G.undefinedTerms(M).map(u => u.term), ['Sku Code']); assert.strictEqual(G.usage(M).get('email address').length, 2);
assert.strictEqual(m.validate(M), null);
// rename follows the columns, in either casing
assert.strictEqual(G.rename(M, g.id, 'E-mail Address'), 2); assert.deepStrictEqual([mail.gt, prod.a[1].gt, g.term], ['E-mail Address', 'E-mail Address', 'E-mail Address']);
G.add(M, 'Other'); assert.throws(() => G.rename(M, g.id, 'other'), /already has/); assert.throws(() => G.rename(M, 'nope', 'x'), /No such term/);
assert.strictEqual(G.rename(M, g.id, 'E-mail Address'), 2, 'renaming to the same text is allowed');
// define the rest from the columns: drafts, nothing invented, and a second call adds nothing
const added = G.fromAttributes(M); assert.deepStrictEqual(added.map(x => [x.term, x.status, x.def]), [['Sku Code', 'draft', undefined]]); assert.strictEqual(G.fromAttributes(M).length, 0);
// the thread names the gap
{ const X = clone(M); X.glossary = X.glossary.filter(t => t.term !== 'Sku Code'); const c = U.threadCheck(X).checks.find(x => /business term a column uses/.test(x.name || x.label)); assert.ok(c && !c.ok, 'an undefined term fails the check');
  assert.ok(U.threadCheck(M).checks.find(x => /business term a column uses/.test(x.name || x.label)).ok); }
// validation of the new fields
for (const bad of [{ status: 'live' }, { syn: 'x' }, { syn: [1] }, { cat: 5 }, { steward: 'a\nb' }]) { const X = clone(M); Object.assign(X.glossary[0], bad); assert.strictEqual(m.validate(X), 'bad glossary', JSON.stringify(bad)); }
// the project format keeps every field
{ const back = REPO.fromFiles(REPO.toFiles(M)).model; assert.deepStrictEqual(back.glossary.map(x => x.id).sort(), M.glossary.map(x => x.id).sort()); const t = back.glossary.find(x => x.id === g.id); assert.deepStrictEqual([t.abbr, t.status, t.steward, t.cat, t.syn, t.def], ['email', 'approved', 'Ann', 'Contact', ['E-mail', 'Mail'], 'Where we write.']); }
// CSV: out and back in; a formula-looking cell is defended on the way out and restored on the way in
{ const X = clone(M); G.add(X, '=SUM(A1)', { def: 'looks like a formula, "quoted", and\nmultiline' }); const text = G.csv(X);
  assert.ok(text.split('\n')[0].startsWith('"Term","Abbreviation"') && text.includes('"\'=SUM(A1)"') && text.includes('"2"'), 'used-by count and the formula defence');
  const Y = clone(X); Y.glossary = []; const p = G.plan(Y, text); assert.strictEqual(p.create.length, X.glossary.length); assert.deepStrictEqual(p.errors, []); G.apply(Y, p);
  assert.deepStrictEqual(Y.glossary.map(t => [t.term, t.abbr, t.cat, t.status, t.steward, t.syn, t.def]), X.glossary.map(t => [t.term, t.abbr, t.cat, t.status, t.steward, t.syn, t.def]), 'a term survives export and import unchanged');
  assert.strictEqual(m.validate(Y), null);
  assert.deepStrictEqual([G.plan(X, text).create.length, G.plan(X, text).update.length, G.plan(X, text).same], [0, 0, X.glossary.length], 'importing the file you exported changes nothing'); }
// importing: update what differs, add what is new, report what is wrong, keep what the file does not mention
{ const X = clone(M), before = X.glossary.length; const p = G.plan(X, 'Term,Status,Definition\nE-mail Address,deprecated,\nBrand New,draft,hello\n,approved,x\nSku Code,nonsense,\nOther,,\nbrand new,draft,dup\n');
  assert.deepStrictEqual([p.create.map(c => c.term), p.update.map(u => [u.term, u.set]), p.same], [['Brand New'], [['E-mail Address', { status: 'deprecated', def: '' }]], 1]);
  assert.strictEqual(p.errors.length, 3, p.errors.join('|')); assert.ok(p.errors.some(e => /status/.test(e)) && p.errors.some(e => /twice/.test(e)) && p.errors.some(e => /needs a name/.test(e)));
  G.apply(X, p); assert.strictEqual(X.glossary.length, before + 1); const t = X.glossary.find(x => x.term === 'E-mail Address'); assert.deepStrictEqual([t.status, t.def, t.abbr], ['deprecated', undefined, 'email'], 'an emptied cell clears the field; a column the file lacks is untouched'); }
assert.throws(() => G.plan(M, 'Foo,Bar\n1,2'), /"Term" column/); assert.throws(() => G.plan(M, 'Term\n'), /no rows/);
// ---- links by id: renaming a term, or a project that renamed it, never breaks a column's link
{
  const X = sample(), ddl = require('../ddl.js'), cu = X.e.find(e => e.id === 'cust'), em = cu.a.find(a => a.n === 'Email'), jn = cu.a.find(a => a.n === 'Joined');
  const t = G.add(X, 'Email Address', { abbr: 'email' });
  G.setTerm(X, em, '  email address '); assert.deepStrictEqual([em.gt, em.gi], ['Email Address', t.id], 'linked by id, in the glossary\'s spelling');
  G.setTerm(X, jn, 'Joined On'); assert.deepStrictEqual([jn.gt, jn.gi], ['Joined On', undefined], 'a term the glossary lacks stays a word'); G.setTerm(X, jn, ''); assert.deepStrictEqual([jn.gt, jn.gi], [undefined, undefined]);
  // a term renamed behind the columns' backs (a merge, a macro, a hand edit of the file): the id still finds it
  t.term = 'Contact Email'; assert.strictEqual(m.termText(X)(em), 'Contact Email'); assert.strictEqual(G.usage(X).get('contact email').length, 1); assert.deepStrictEqual(G.undefinedTerms(X), []);
  assert.strictEqual(ddl.toSchema(X, 'databricks').tables.find(x => x.name.endsWith('Customer')).columns.find(c => c.name === 'Email').tags.dbx_business_glossary_term, 'Contact Email', 'the export uses the current spelling');
  assert.strictEqual(U.threadRows(X).find(r => r.includes('Email'))[6], 'Contact Email'); assert.strictEqual(G.sync(X), 1); assert.strictEqual(em.gt, 'Contact Email'); assert.strictEqual(G.sync(X), 0, 'sync is idempotent');
  // the model still validates; a malformed id does not
  assert.strictEqual(m.validate(X), null); { const Y = clone(X); Y.e[0].a[1].gi = 'a b'; assert.match(m.validate(Y), /gi is not a valid glossary term id/); }
  // renaming through the glossary keeps both columns, linked and spelt alike
  const p = X.e.find(e => e.id === 'prod').a[1]; G.setTerm(X, p, 'contact email'); assert.strictEqual(G.rename(X, t.id, 'Mail Address'), 2); assert.deepStrictEqual([em.gt, p.gt, em.gi, p.gi], ['Mail Address', 'Mail Address', t.id, t.id]);
  // deleting the term: the columns keep the word, the dead id goes, and the gap is reported; adding the term again links them again
  X.glossary = X.glossary.filter(g => g.id !== t.id); assert.strictEqual(m.termText(X)(em), 'Mail Address'); assert.deepStrictEqual(G.undefinedTerms(X).map(u => [u.term, u.uses]), [['Mail Address', 2]]);
  assert.strictEqual(G.sync(X), 2); assert.deepStrictEqual([em.gt, em.gi], ['Mail Address', undefined]);
  const t2 = G.add(X, 'mail address'); assert.deepStrictEqual(G.undefinedTerms(X), []); G.sync(X); assert.deepStrictEqual([em.gt, em.gi, p.gi], ['Mail Address', t2.id, t2.id], 'the column keeps its own spelling');
  // the project format keeps the link
  { const back = REPO.fromFiles(REPO.toFiles(X)).model; assert.deepStrictEqual(back.e.find(e => e.id === 'cust').a.find(a => a.n === 'Email').gi, t2.id); }
  // copying entities to another project does not carry a foreign id into it: the word links by text where the term exists
  { const Z = sample(), c = m.copyEntities(X, ['cust']); G.add(Z, 'Mail Address'); const made = m.pasteEntities(Z, c, 10, 10); assert.ok(made.length); G.sync(Z);
    const a = m.ent(Z, made[0]).a.find(q => q.n === 'Email'); assert.strictEqual(a.gt, 'Mail Address'); assert.strictEqual(a.gi, Z.glossary[0].id, 'linked to the other project\'s own term'); assert.strictEqual(m.validate(Z), null); }
}

// ---- suggestions: proposals only, from names, synonyms and abbreviations
{
  const X = sample(), cu = X.e.find(e => e.id === 'cust'), pr = X.e.find(e => e.id === 'prod'), pe = X.e.find(e => e.id === 'person');
  cu.a.push({ id: 'cid', n: 'cust_id', t: 'INTEGER' }, { id: 'cdel', n: 'Deleted Flag', t: 'BOOLEAN' }, { id: 'cnm', n: 'Name', t: 'TEXT' }); pe.a.push({ id: 'pnm2', n: 'Nick', t: 'TEXT' });
  const none = G.suggest(X); assert.deepStrictEqual(none, [], 'no terms, no proposals');
  const ce = G.add(X, 'Customer Email', { syn: ['Email', 'Login'] }), c = G.add(X, 'Customer', { abbr: 'cust' }), id = G.add(X, 'Identifier', { abbr: 'id' }), ci = G.add(X, 'Customer Identifier'),
    cn = G.add(X, 'Customer Name'), sku = G.add(X, 'Sku'), dead = G.add(X, 'Deleted Flag', { status: 'deprecated' }), n1 = G.add(X, 'Nickname', { syn: ['Nick'] }), n2 = G.add(X, 'Handle', { syn: ['Nick'] });
  const why = Object.fromEntries(G.suggest(X).map(p => [`${p.entity}.${p.column}`, [p.term, p.how]]));
  assert.deepStrictEqual(why, { 'Customer.Email': ['Customer Email', 'syn'], 'Customer.cust_id': ['Customer Identifier', 'exp'], 'Customer.Name': ['Customer Name', 'pre'], 'Product.Sku': ['Sku', 'name'], 'Person.Id': ['Identifier', 'abbr'] }); // a lone abbreviation is the weakest guess, and still only a proposal
  // a deprecated term and an ambiguous name (Nick is a synonym of two terms) are not proposed; keys are left alone
  assert.ok(!why['Customer.Deleted Flag'] && !why['Person.Nick'] && !why['Customer.Id'] && !why['Customer Order.Customer_Id']);
  // nothing is written by asking
  assert.ok(X.e.every(e => e.a.every(a => !a.gt && !a.gi)), 'proposals change nothing');
  // accepting links the column by id; a second accept, or a column that has since named something else, changes nothing
  const list = G.suggest(X), name = list.find(q => q.column === 'Name'); assert.strictEqual(G.accept(X, list.slice(0, 2)), 2); const first = list[0], col = X.e.find(e => e.id === first.eid).a.find(a => a.id === first.aid);
  assert.deepStrictEqual([col.gt, col.gi], [first.term, first.tid]); assert.strictEqual(G.accept(X, list.slice(0, 2)), 0, 'already linked'); G.setTerm(X, cu.a.find(a => a.n === 'Name'), 'Something Else'); assert.strictEqual(G.accept(X, [name]), 0, 'the person named it first');
  assert.strictEqual(m.validate(X), null); assert.ok(G.suggest(X).length < list.length, 'accepted columns drop out');
}
// ---- a macro that rewrites a linked column's word meant the new word
{
  const X = sample(), a = X.e[0].a.find(q => q.n === 'Email'), t = G.add(X, 'Email Address'), o = G.add(X, 'Other Term'); G.setTerm(X, a, 'Email Address');
  const Y = clone(X), b = Y.e[0].a.find(q => q.n === 'Email'); b.gt = 'other term'; G.adoptEdits(Y, X); assert.deepStrictEqual([b.gt, b.gi], ['other term', o.id], 'the automation script\'s word wins (as it spelt it), linked to the term it names');
  const Z = clone(X); Z.e[0].a.find(q => q.n === 'Email').gt = 'Brand New Word'; G.adoptEdits(Z, X); assert.deepStrictEqual([Z.e[0].a.find(q => q.n === 'Email').gt, Z.e[0].a.find(q => q.n === 'Email').gi], ['Brand New Word', undefined]);
  const W = clone(X); G.adoptEdits(W, X); assert.deepStrictEqual(W, X, 'an automation script that did not touch it changes nothing');
}
console.log('glossary ok');
