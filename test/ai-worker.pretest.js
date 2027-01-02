const assert = require('node:assert/strict');
const test = require('node:test');
const { propose } = require('../ai-worker');
const { mountOwned, syncFks, syncConcepts, syncPhysical } = require('../model');
const { build } = require('../ai-payload');

function preview() {
  const root = {
    name: 'Full model', target: 'postgres', pm: 'physical',
    e: [{ id: 'source', n: 'Source', x: 0, y: 0, a: [{ id: 'key', n: 'Key', t: 'int', pk: true }] },
      { id: 'private', n: 'Private', x: 1, y: 1, a: [], d: 'Unsent', sec: { pii: true } }],
    r: [],
    physical: [{ id: 'physical', n: 'Warehouse', target: 'mysql', owned: { v: 1, entities: [], rels: [], counters: { e: 0, r: 0 } } }],
  };
  syncFks(root); syncPhysical(root); // preview is captured after commit normalization
  const { aliasMap, sentText } = build(root);
  return { baseModel: root, aliasMap, sentText, namespace: 'logical' };
}

test('the worker applies aliases and new refs to the full root, then normalizes like commit', async () => {
  const job = preview(), before = structuredClone(job.baseModel);
  const { model: after, groups, counts } = await propose({ ...job, ops: [
    { op: 'renameEntity', e: 'E1', n: 'Parent' }, { op: 'addEntity', ref: 'dest', n: 'Destination' },
    { op: 'addRel', p: 'E1', c: 'dest' },
  ] });
  const dest = after.e[2];
  assert.match(dest.id, /^[\w-]+$/);
  assert.notEqual(dest.id, 'dest');
  assert.deepEqual(dest.a[0].fk, { rel: after.r[0].id, ref: 'key' });
  assert.deepEqual(groups.map(g => g.label), ['Deletions', 'Renames', 'Changes', 'Additions', 'Descriptions']);
  assert.equal(counts.Renames, 1);
  assert.equal(counts.Additions, 3); // entity, relationship and generated FK
  assert.equal(groups[3].rows.filter(row => row.kind === 'a').length, 1);
  assert.equal(Object.hasOwn(dest, 'sec'), false);
  assert.equal(after.physical[0].target, 'postgres');
  assert.deepEqual(after.physical[0].owned, before.physical[0].owned);
  assert.equal(JSON.stringify(after.e[1]), JSON.stringify(before.e[1]));
  assert.deepEqual(job.baseModel, before);
  const committed = structuredClone(after);
  syncFks(committed); syncConcepts(committed); syncPhysical(committed);
  assert.equal(JSON.stringify(after), JSON.stringify(committed));
});

test('provider clarification never builds a candidate or mixes with operations', async () => {
  const job = preview(), clarify = 'Does Ghost reference customer_id or matched_customer_id?';
  const rename = { op: 'renameEntity', e: 'E1', n: 'Changed' };
  const run = (ops, allowNotes = true) => propose({ ...job, allowNotes, text: JSON.stringify(ops) });
  assert.deepEqual(await run([{ clarify }]), { clarify });
  await assert.rejects(run([{ clarify }, rename]), /unknown operation/);
  await assert.rejects(run([{ clarify }], false), /unknown operation/);
  const proposal = await run([{ omitted: 'Selecting the physical schema is not supported.' }, rename]);
  assert.equal(proposal.assistantNote, 'Selecting the physical schema is not supported.');
  assert.equal(proposal.model.e[0].n, 'Changed');
});

test('a clarified alternate key on an existing entity never opens a column-only review', async () => {
  const { baseModel } = preview();
  baseModel.e = [{ ...baseModel.e[0], n: 'Sales', a: [{ id: 'sale', n: 'sale_id', t: 'INT', pk: true }] }];
  const before = structuredClone(baseModel);
  const latestAdvice = 'C1: Do not add columns by guess. Decide first what a sale is in your business, then declare the business key as an alternate key, and check existing rows for duplicate values and resolve them before declaring it unique.\nOne question: what natural business identifier does a sale carry, and is it unique per sale?\nC2: Rename Sales to Orders.';
  const question = 'For this demo each sale has a unique receipt number. Apply C1 using receipt_number.';
  const add = { op: 'addAttr', e: 'E1', ref: 'receipt', n: 'receipt_number', t: 'TEXT', item: 'C1' };
  const rename = { op: 'renameEntity', e: 'E1', n: 'Orders', item: 'C2' };
  const run = (ops, request = question) => propose({ baseModel, ...build(baseModel), namespace: 'logical',
    allowNotes: true, latestAdvice, question: request, text: JSON.stringify(ops) });
  for (const ops of [[add], [add, { op: 'addAlternateKey', e: 'E1' }], [add, rename], [{ omitted: 'The key was omitted.' }]]) {
    const result = await run(ops);
    assert.equal(result.model, undefined);
    assert.equal(result.groups, undefined);
    assert.match(result.clarify, /cannot create alternate keys.*not changed.*Attributes.*duplicates.*Keys/);
    assert.doesNotMatch(result.clarify, /not opened for review/);
  }
  const mixed = await run([add, rename], 'Apply C1 and C2.');
  assert.deepEqual(Object.keys(mixed), ['clarify']);
  assert.match(mixed.clarify, /C2 was not opened for review\. Ask for it again without C1\. Describe the change directly\./);
  assert.deepEqual(baseModel, before);
  assert.equal((await run([rename], 'Apply C2 only.')).model.e[0].n, 'Orders');
  await assert.rejects(run([add, rename], 'Apply C2 only.'), /unselected/);
});

test('an alternate key in selected advice blocks a partial rename review', async t => {
  const { baseModel } = preview();
  baseModel.e = [{ ...baseModel.e[0], n: 'Sales', a: [
    { id: 'sale', n: 'sale_id', t: 'INT', pk: true }, { id: 'receipt', n: 'receipt_number', t: 'TEXT' },
  ] }];
  const run = (latestAdvice, question, item) => propose({ baseModel, ...build(baseModel), namespace: 'logical', allowNotes: true,
    latestAdvice, question, text: JSON.stringify([{ op: 'renameEntity', e: 'E1', n: 'Orders', ...(item && { item }) }]) });
  const rename = 'C1: Rename Sales to Orders';
  for (const continuation of [
    '.\nCreate an alternate key on receipt_number.',
    ', then declare Sales.receipt_number as an alternate key.',
    '.\nDeclare Sales.receipt_number as an alternate key.',
    '.\nAlso add an alternate key on receipt_number.',
    '.\nMake receipt_number an alternate key.',
    '.\nAlso create an alternate key on receipt_number.',
    '.\nNext, create an alternate key on receipt_number.',
    '.\n- For uniqueness, mark `Sales.receipt_number`\n  as an alternate key.',
    '.\nAdd a new alternate key on receipt_number.',
    '.\nCreate a composite alternate key on receipt_number and sale_id.',
    '.\nDesignate receipt_number as an alternate key.',
    '.\nPromote receipt_number to an alternate key.',
    '.\nreceipt_number should be an alternate key.',
    '.\nAlso add receipt_number as an alternate key.',
    '.\nCreate an alternate-key constraint on receipt_number.',
    '.\nAdd a unique alternate key on receipt_number.',
    '.\nUse receipt_number as an alternate key.',
    '.\nThe existing alternate key stays unchanged, but use sale_id as a second alternate key.',
    '.\nThe existing alternate key should cover receipt_number and sale_id.',
    '.\nThe alternate key is on receipt_number.',
    '.\nIndependently enforce a unique constraint on receipt_number.',
    '.\nMake receipt_number unique.',
    '.\nOnly rename if receipt_number is unique.',
    '.\nreceipt_number should uniquely identify a sale.',
  ]) {
    await t.test(continuation.trim(), async () => {
      const result = await run(rename + continuation, 'Apply C1.', 'C1');
      assert.equal(result.model, undefined);
      assert.match(result.clarify, /cannot create alternate keys/);
      assert.match(result.clarify, /Reply yes or no/);
      assert.equal(result.renameConfirmation.model.e[0].n, 'Orders');
    });
  }
  const separate = `${rename}.\nC2: Create an alternate key on receipt_number.`;
  assert.equal((await run(separate, 'Apply C1.', 'C1')).model.e[0].n, 'Orders');
  assert.equal((await run(separate, 'Rename Sales to Orders.')).model.e[0].n, 'Orders');
  for (const advice of [
    `${rename}.\nPlural table names match the rest of your model.`,
    `${rename}.\nThis makes the name clearer.`,
    `**${rename}**\n- Why: the table holds many orders.`,
  ]) {
    await t.test(advice, async () => {
      const result = await run(advice, 'Apply C1.', 'C1');
      assert.equal(result.model, undefined);
      assert.match(result.clarify, /Reply yes or no/);
      assert.equal(result.renameConfirmation.model.e[0].n, 'Orders');
    });
  }
  baseModel.e[0].ak = [{ id: 'receipt-key', n: 'Receipt', cols: ['receipt'] }];
  for (const context of [
    'The existing alternate key stays unchanged.',
    'The alternate key on receipt_number stays the same.',
    'Do not change the existing alternate key.',
    'The existing alternate key on receipt_number is unaffected.',
    'Sales.receipt_number is already an alternate key.',
    'The alternate key is on receipt_number.',
    'Sales already has an alternate key on receipt_number.',
    'The existing alternate key on receipt_number remains unchanged.',
    'Keep the existing alternate key unchanged.',
  ]) {
    await t.test(context, async () => {
      const result = await run(`${rename}.\n${context}`, 'Apply C1.', 'C1');
      assert.equal(result.model?.e[0].n, 'Orders');
      assert.deepEqual(result.model.e[0].ak, baseModel.e[0].ak);
      assert.equal(result.counts.Renames, 1);
      assert.equal(result.omitted, undefined);
      assert.equal(result.assistantNote, undefined);
    });
  }
  const inlineContext = await run(`${rename}, because Sales already has an alternate key on receipt_number.`, 'Apply C1.', 'C1');
  assert.equal(inlineContext.model?.e[0].n, 'Orders');
  assert.deepEqual(inlineContext.model.e[0].ak, baseModel.e[0].ak);
});

test('mixed legacy key advice needs independent user confirmation, not provider assurance', async () => {
  const { baseModel } = preview();
  baseModel.e = [{ ...baseModel.e[0], n: 'Sales', a: [
    { id: 'sale', n: 'sale_id', t: 'INT', pk: true }, { id: 'receipt', n: 'receipt_number', t: 'TEXT' },
  ] }];
  const rename = { op: 'renameEntity', e: 'E1', n: 'Orders', item: 'C1' };
  const run = (clause, question = 'Apply C1.', edit = rename) => propose({ baseModel, ...build(baseModel),
    namespace: 'logical', allowNotes: true, latestAdvice: `C1: Rename Sales to Orders.\n${clause}`,
    question, text: JSON.stringify([{ omitted: 'Definitely independent.' }, edit]) });
  for (const clause of ['Enforce uniqueness on receipt_number.', 'Rename only if receipt_number is unique.']) {
    const reply = await run(clause);
    assert.equal(reply.model, undefined);
    assert.match(reply.clarify, /receipt_number/);
    assert.match(reply.clarify, /Reply yes or no/);
    assert.equal(reply.renameConfirmation.model.e[0].n, 'Orders');
    assert.match(reply.renameConfirmation.omitted, /receipt_number.*not checked or applied/);
    assert.equal(reply.renameConfirmation.assistantNote, undefined);
    const wrong = await run(clause, 'Apply C1.', { ...rename, n: 'Returns' });
    assert.equal(wrong.model, undefined);
    assert.equal(wrong.renameConfirmation, undefined);
  }
  const unclassified = await run('Only rename after no two rows can share receipt_number.');
  assert.equal(unclassified.model, undefined);
  assert.match(unclassified.clarify, /no two rows can share receipt_number/);
  baseModel.e[0].ak = [{ id: 'receipt-key', n: 'Receipt', cols: ['receipt'] }];
  const kept = await run('Keep the current alternate key unchanged.');
  assert.equal(kept.model.e[0].n, 'Orders');
  assert.deepEqual(kept.model.e[0].ak, baseModel.e[0].ak);
  assert.equal(kept.omitted, undefined);
});

test('every selected rename spelling checks its remaining advice', async () => {
  const { baseModel } = preview();
  baseModel.e[0].n = 'Sales Order';
  const condition = 'Do not rename until duplicates are removed.';
  const rename = { op: 'renameEntity', e: 'E1', n: 'Orders' };
  const job = { ...build(baseModel), baseModel, namespace: 'logical', allowNotes: true, question: 'Apply C1.' };
  for (const heading of ['Rename Sales Order to Orders.', 'Rename "Sales Order" to "Orders".',
    'Rename the Sales Order table to Orders.', 'Sales Order, logical rename → Proposed logical name: *Orders*.',
    'Logical rename of Sales Order\nSuggested logical name: `Orders`.']) {
    const run = (tail, operations = [rename]) => propose({ ...job,
      latestAdvice: `C1: ${heading}${tail}`, text: JSON.stringify(operations) });
    assert.equal((await run('')).model?.e[0].n, 'Orders', heading);
    for (const ops of [[rename], [rename, { op: 'omitted', d: 'Done.' }], [{ ...rename, omitted: 'Done.' }]]) {
      const held = await run(`\n${condition}`, ops);
      assert.equal(held.model, undefined, heading);
      assert.match(held.clarify, /Reply yes or no/, heading);
      assert.equal(held.renameConfirmation?.model.e[0].n, 'Orders', heading);
      assert.ok(held.renameConfirmation.omitted.includes(condition), heading);
    }
  }
  const held = await propose({ ...job, latestAdvice: `${condition}\nC1: Rename Sales Order to Orders.`, text: JSON.stringify([rename]) });
  assert.equal(held.model, undefined);
  assert.ok(held.renameConfirmation.omitted.includes(condition));
});

test('structured key targets disclose exact omissions and hold dependent edits', async () => {
  const job = preview();
  const key = { op: 'addAlternateKey', e: 'E1', a: ['E1.1'] };
  const run = async (requires, keyOp = key, picks = ['C1', 'C2']) => {
    const { plan } = await propose({ ...job, recommend: true, text: JSON.stringify({ recommendations: [
      { requires: [], operations: [keyOp] }, { requires, operations: [{ op: 'renameEntity', e: 'E1', n: 'Orders' }] },
    ] }) });
    return propose({ ...job, plan, question: `Apply ${picks.join(' and ')}.`, text: JSON.stringify([{ apply: picks }]) });
  };
  const independent = await run([]);
  assert.equal(independent.model.e[0].n, 'Orders');
  assert.match(independent.omitted, /alternate key on Source\.Key.*Attributes.*Keys/i);
  const dependent = await run([1]);
  assert.equal(dependent.model, undefined);
  assert.match(dependent.omitted, /Source\.Key.*\nC2: Requires C1/);
  const unselected = await run([], key, ['C2']);
  assert.equal(unselected.model.e[0].n, 'Orders');
  assert.equal(unselected.omitted, undefined);
  const invalid = await run([], { ...key, a: ['E2.1'] });
  assert.equal(invalid.model, undefined);
  assert.doesNotMatch(invalid.clarify ?? invalid.omitted, /Private/);
});

test('legacy advice cannot silently tighten an existing column', async () => {
  const job = preview();
  job.baseModel.e[0].a.push({ id: 'received', n: 'received_on', t: 'DATE', nn: false });
  const run = question => propose({ ...job, ...build(job.baseModel), allowNotes: true, question,
    latestAdvice: 'Change the definition to exclude pending rows. Only then make received_on required.',
    text: JSON.stringify([{ op: 'setAttrNull', a: 'E1.2', nn: true }]) });
  const withheld = await run('Apply your suggestions.');
  assert.match(withheld.clarify, /did not open Review[\s\S]*Change Source\.received_on to required\./);
  for (const question of ['Make Source.received_on mandatory.', 'Change Source.received_on to mandatory.']) {
    assert.equal((await run(question)).model.e[0].a[1].nn, true);
  }
  for (const question of ['Change Other.received_on to required.', 'Change Source.received_on to optional.']) {
    assert.ok((await run(question)).clarify);
  }
  assert.equal(withheld.model, undefined);
  assert.equal((await run('Make Source.received_on required.')).model.e[0].a[1].nn, true);
  assert.equal(job.baseModel.e[0].a[1].nn, false);
});

test('whole-advice review accepts Markdown labels without ignoring prerequisites', async () => {
  const job = preview();
  job.baseModel.e[0].a[0].d = 'Unsent';
  const latestAdvice = 'Here are my recommendations:\n- **C1:** Add nullable recorded_on DATE to Source.\n- **C2:** Describe Source.Key: "Revised".';
  const text = JSON.stringify([{ op: 'addAttr', e: 'E1', ref: 'recorded', n: 'recorded_on', t: 'DATE', nn: false },
    { op: 'setAttrDesc', a: 'E1.1', d: 'Revised' }]);
  const run = (advice, ops = text) => propose({ ...job, ...build(job.baseModel), allowNotes: true, latestAdvice: advice,
    question: 'Update the model as per your recommendations.', text: ops });
  const reviewed = await run(latestAdvice);
  assert.deepEqual(reviewed.model?.e[0].a.map(({ n, d }) => [n, d]), [['Key', 'Unsent'], ['recorded_on', undefined]]);
  assert.match(reviewed.omitted, /Description of Source\.Key:.*not sent/);
  for (const advice of [latestAdvice + '\nC1 requires C2.', latestAdvice.replace('to Source.', 'to Source only after C2.')]) {
    const withheld = await run(advice);
    assert.equal(withheld.model, undefined);
    assert.match(withheld.omitted, /not be separated safely/);
  }
  const [add] = JSON.parse(text);
  const withNote = note => run(latestAdvice, JSON.stringify([{ omitted: note }, add]));
  const reported = (await withNote('C2: omitted.')).model;
  assert.ok(reported);
  reviewed.model.e[0].a.at(-1).id = reported.e[0].a.at(-1).id; // Each proposal allocates a fresh ID.
  assert.deepEqual(reported, reviewed.model);
  assert.equal((await withNote('C2 description was not provided.')).model, undefined);
  assert.equal((await withNote('C1 requires C2, which was not provided.')).model, undefined);
});

test('a direct rename is not a partial application of earlier advice', async () => {
  const job = preview();
  job.baseModel.e[0].a[0].d = 'Unsent';
  job.baseModel.e[0].a.push({ id: 'mix', n: 'Mix', t: 'INT' });
  const latestAdvice = 'C3: Source.Key description: "Pigment"\nC4: Rename Source.Mix to Blend.\nC4 depends on C3.';
  const run = (question, advice = latestAdvice) => propose({ ...job, ...build(job.baseModel), allowNotes: true, latestAdvice: advice, question,
    text: JSON.stringify([{ op: 'renameAttr', a: 'E1.2', n: 'Blend' }]) });
  // A repeated C4 heading is already rejected before selection.
  await assert.rejects(run('Apply C4 only.'), /Unmatched recommendation C4/);
  assert.ok((await run('Apply C4 only.', latestAdvice.replace('C4 depends on C3.', 'Both changes belong together.'))).clarify);
  const denied = await run('Please apply all your recommendations.');
  assert.equal(denied.model, undefined);
  assert.match(denied.omitted, /Description of Source\.Key:.*not sent[\s\S]*not be separated safely/);
  for (const question of ['Rename Source.Key to Blend.', 'Rename Mix to Other.']) {
    assert.ok((await run(question)).clarify, question);
  }
  assert.equal((await run('Rename Source.Mix to Blend.')).model.e[0].a[1].n, 'Blend');
});

test('a selected model-review rename reviews only the explicitly drafted change', async () => {
  const job = preview(), rename = { op: 'renameEntity', e: 'E1', n: 'Changed' };
  const latestAdvice = 'Source has an unclear name. Why: readers cannot identify it. Fix: rename it to Changed.';
  const question = `Make only the change that fixes this one problem, and nothing else: ${latestAdvice}`;
  const run = (ops, overrides) => propose({ ...job, allowNotes: true, question,
    latestAdvice: latestAdvice.replace(' Why:', '\nWhy:').replace(' Fix:', '\nFix:'), reviewFix: latestAdvice,
    text: JSON.stringify(ops), ...overrides });
  const direct = { question: 'Rename the Source table to Changed.', reviewFix: undefined };
  assert.equal((await run([rename])).model?.e[0].n, 'Changed');
  assert.equal((await run([rename], direct)).model?.e[0].n, 'Changed');
  for (const ops of [[{ ...rename, e: 'E2' }], [{ ...rename, n: 'Wrong' }],
    [rename, { op: 'addAttr', e: 'E1', n: 'extra', t: 'TEXT' }]]) {
    assert.equal((await run(ops)).model, undefined);
    assert.equal((await run(ops, direct)).model, undefined);
  }
  for (const overrides of [{ question: 'Please apply all your recommendations.' }, { reviewFix: undefined },
    { latestAdvice: undefined }, { latestAdvice: 'Different finding.' }, { latestAdvice: `First update the description. ${latestAdvice}` }]) {
    assert.equal((await run([rename], overrides)).model, undefined);
  }
  for (const conditional of [
    latestAdvice.replace('Changed.', 'Changed only after updating its description.'),
    latestAdvice.replace('readers cannot identify it.', 'Rename Source only after Private is described.'),
    latestAdvice.replace('readers cannot identify it.', 'readers cannot identify it. Establish the definition of Private first.'),
    latestAdvice.replace('has an unclear name.', 'has an unclear name following a change to its definition.'),
  ]) {
    const reply = await run([rename], { question: question.replace(latestAdvice, conditional), latestAdvice: conditional,
      reviewFix: conditional });
    assert.match(reply.clarify, /did not open Review/, conditional);
    assert.equal(reply.model, undefined);
  }
  assert.equal((await run([{ omitted: 'The prerequisite description was not updated.' }, rename])).model, undefined);
});

test('wrapped provider operations still honor numbered selection and omissions', async () => {
  const job = { ...preview(), proposalEnvelope: true, allowNotes: true,
    question: 'Apply C1 and C2', latestAdvice: 'C1: Rename Source to Changed.\nC2: Update relationship verb phrases.' };
  const omitted = 'C2: Relationship verb phrases are not supported.';
  const rename = { op: 'renameEntity', e: 'E1', n: 'Changed', item: 'C1' };
  const run = operations => propose({ ...job, text: JSON.stringify({ operations }) });
  const result = await run([{ omitted }, rename]);
  assert.equal(result.assistantNote, omitted);
  assert.equal(result.model.e[0].n, 'Changed');
  assert.equal(result.model.e[0].pn, 'Source');
  await assert.rejects(run([{ ...rename, item: 'C3' }]), /unselected recommendation/);
});

test('dash-labelled advice binds untagged edits only to an unambiguous selected target', async () => {
  const job = { ...preview(), allowNotes: true, question: 'Apply C1 to C2. Keep physical names and keys unchanged.',
    latestAdvice: '**C1—Source, description:**\n"Sales source."\n**C2 — R3 verb phrases**\n**C3 — Source.Key, logical name**' };
  const run = (ops, overrides) => propose({ ...job, ...overrides, text: JSON.stringify(ops) });
  const edit = { op: 'setEntityDesc', e: 'E1', d: 'Sales source.' };
  const result = await run([edit]);
  assert.equal(result.model.e[0].d, edit.d);
  assert.match(result.omitted, /C2 verb phrases for R3/);
  await assert.rejects(run([{ op: 'renameAttr', a: 'E1.1', n: 'New key' }]), /unselected recommendation/);
  await assert.rejects(run([{ ...edit, item: 'C3' }]), /unselected recommendation/);
  await assert.rejects(run([edit], { latestAdvice: job.latestAdvice + '\nC4: Describe Source.' }), /unselected recommendation/);
});

for (const advice of ['Verb phrases on R3', 'Verb-phrases on R3', 'R3: vp: places, vc: is placed by', 'Relationship wording\n- vp: places\n- R3\n- vc: is placed by']) {
  test(`selected verb phrases are listed as not included: ${advice.replaceAll('\n', ' ')}`, async () => {
    const job = { ...preview(), allowNotes: true, latestAdvice: `C1: Describe Source.\nC4: ${advice}` };
    const text = JSON.stringify([{ op: 'setEntityDesc', e: 'E1', d: 'Sales source.', item: 'C1' }]);
    const selected = await propose({ ...job, text, question: 'Apply C1 and C4' });
    assert.equal(selected.model.e[0].d, 'Sales source.');
    assert.equal(selected.omitted, 'C4 verb phrases for R3. Chat cannot edit verb phrases; use the relationship editor.');
    assert.equal((await propose({ ...job, text, question: 'Apply C1 only' })).omitted, undefined);
  });
}

test('numbered follow-ups bind the rename destination and honor a change of plan', async () => {
  const latestAdvice = 'C2: Key logical name → Legacy Order Reference.\nC3: Source: "The order lifecycle stage."';
  const run = (question, ops) => propose({ ...preview(), allowNotes: true, latestAdvice, question, text: JSON.stringify(ops) });
  const rename = { op: 'renameAttr', a: 'E1.1', n: 'Legacy Order Reference', item: 'C2' };
  const desc = { op: 'setEntityDesc', e: 'E1', d: 'The order lifecycle stage.' };
  const refine = 'Change of plan. Keep Key unchanged. Apply only C3 to Source. Leave everything else alone.';
  await assert.rejects(run('Apply C2', [{ ...rename, n: 'Different Order Reference' }]), /unselected/);
  await assert.rejects(run(refine, [desc, { ...rename, item: undefined }]), /unselected/);
  assert.equal((await run(refine, [desc])).model.e[0].d, desc.d);
  const mixed = await run('Apply C2 and C3', [{ ...desc, omitted: 'C2 is applied.' }, rename]);
  assert.equal(mixed.model.e[0].d, desc.d);
  assert.equal(mixed.model.e[0].a[0].n, rename.n);
  assert.equal(mixed.omitted, undefined);
});

for (const [format, marker] of [
  ['quoted detail', 'C2: Source.Code, logical rename\n“Legacy Code”'],
  ['labelled detail', 'C2: Source.Code, logical rename\nProposed logical name: `Legacy Code`'],
  ['inline destination', 'C2: Rename Source.Code to "Legacy Code"'],
  ['bold detail', 'C2: Source.Code, logical rename\n**Legacy Code**'],
  ['suggested name', 'C2: Source.Code\nSuggested logical name: *Legacy Code*'],
  ['inline proposed name', 'C2: Source.Code, logical rename → Proposed logical name: *Legacy Code*'],
]) {
  for (const [placement, tail, ambiguous] of [
    ['single', ' (physical name unchanged).', false],
    ['single with a two-part rationale', ' (used on open or closed records).', false],
    ['conditional alternative', ' (physical name unchanged).\nIf external, use “External Code” instead.', true],
    ['adjacent choice', ' or “External Code”.', true],
    ['choice after annotation', ' (physical name unchanged) or “External Code”.', true],
    ['choice on continuation line', '\n\nor “External Code”.', true],
    ['choice across a line wrap', ' (physical name unchanged)\n- or\n  “External Code”.', true],
    ['parenthesized choice', ' (or “External Code”).', true],
    ['annotation introduces a choice', ' (recommended, or “External Code”).', true],
    ['dash in an annotation', ' (recommended — _or_ “External Code”).', true],
    ['dashed choice', ' — or “External Code”.', true],
    ['bold choice', ' **or** “External Code”.', true],
    ['italic choice', ' _or_ “External Code”.', true],
    ['compound choice', ' and/or “External Code”.', true],
    ['wrapped annotation before choice', '\n(physical name unchanged) or “External Code”.', true],
    ['bold choice bullet', ' (physical name unchanged).\n- **Or** *External Code*.', true],
  ]) {
    test(`numbered rename: ${format}, ${placement}`, async () => {
      const { baseModel } = preview();
      baseModel.e[0].a.push({ id: 'code', n: 'Code', t: 'BIGINT', nn: true });
      baseModel.e[0].ak = [{ id: 'uk', n: 'uk_source_code', cols: ['code'] }];
      syncPhysical(baseModel);
      const text = JSON.stringify([{ op: 'renameAttr', a: 'E1.2', n: 'Legacy Code', item: 'C2' }]);
      const result = propose({ ...build(baseModel), baseModel, namespace: 'logical', allowNotes: true, question: 'Apply C2',
        latestAdvice: `${marker}${tail}\n**C3: Describe Source.**`, text });
      if (ambiguous) await assert.rejects(result, { message: 'Ambiguous rename C2\tCode\tExternal Code' });
      else if (placement !== 'single') {
        const held = await result;
        assert.equal(held.model, undefined);
        assert.match(held.clarify, /Reply yes or no/);
        assert.equal(held.renameConfirmation.model.e[0].a[1].n, 'Legacy Code');
      } else {
        const { model } = await result;
        assert.deepStrictEqual(model.e[0].a[1], { ...baseModel.e[0].a[1], n: 'Legacy Code', pn: 'Code' });
        assert.deepStrictEqual(model.e[0].ak, baseModel.e[0].ak);
      }
    });
  }
}

test('a marked alternative is not a selection of either name', async () => {
  const { baseModel } = preview();
  baseModel.e[0].n = 'Sales';
  baseModel.e[0].a.push({ id: 'marker', n: 'marker', t: 'BIGINT', nn: true });
  syncPhysical(baseModel);
  const single = 'C2: Sales.marker, logical rename → Proposed logical name: *Intake Token* (physical name unchanged).';
  const run = (latestAdvice, n) => propose({ ...build(baseModel), baseModel, namespace: 'logical', allowNotes: true,
    question: 'Apply C2 only', latestAdvice, text: JSON.stringify([{ op: 'renameAttr', a: 'E1.2', n }]) });
  assert.deepStrictEqual((await run(single, 'Intake Token')).model.e[0].a[1], { ...baseModel.e[0].a[1], n: 'Intake Token', pn: 'marker' });
  for (const name of ['Intake Token', 'Legacy Token']) {
    await assert.rejects(run(`${single}\n- **Or** *Legacy Token*.`, name), { message: 'Ambiguous rename C2\tmarker\tLegacy Token' });
  }
});

test('Local, OpenAI JSON mode and OpenRouter apply the same selection constraints', async () => {
  const { WIRES } = require('../ai-providers');
  const job = preview(), question = 'Apply C2 and C4 only';
  const rename = { op: 'renameAttr', a: 'E1.1', n: 'Shipment Ref', item: 'C2' };
  const omitted = { omitted: 'C4: R1 verb phrases need the relationship editor.' };
  const formats = [
    ['local', 'synthetic-local', 'C2: Rename Source.Key to “Shipment Ref”'],
    ['openai', 'gpt-4.1-mini', '**C2 — Logical rename of Key**\n**Logical name:** `Shipment Ref`'],
    ['openrouter', 'example/model', 'C2: Source.Key\n- Suggested logical name: *Shipment Ref*'],
  ];
  for (const [provider, model, latestAdvice] of formats) {
    const wire = WIRES[provider];
    const { proposalEnvelope } = wire.request(question, [], model, 'propose', question);
    assert.equal(!!proposalEnvelope, provider === 'openai');
    const run = (ops, advice = latestAdvice) => {
      const content = JSON.stringify(proposalEnvelope ? { operations: ops } : ops);
      const { text } = wire.parse(200, JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }));
      return propose({ ...job, allowNotes: true, proposalEnvelope, question, text, latestAdvice: advice });
    };
    const accepted = await run([omitted, rename], `${latestAdvice}\nC4: R1 verb phrases`);
    assert.deepEqual(accepted.model.e[0].a[0], { ...job.baseModel.e[0].a[0], pn: 'Key', n: rename.n }, provider);
    assert.equal(accepted.assistantNote, omitted.omitted);
    for (const extra of [{ ...rename, n: 'Parcel Ref' }, { op: 'renameEntity', e: 'E1', n: 'Member', item: 'C2' }]) {
      await assert.rejects(run([omitted, rename, extra]), /unselected/);
    }
    await assert.rejects(run([{ op: 'omitted' }, rename]), /unselected|unknown operation/);
    for (const label of ['Alternative name:', 'Option B: rename to', 'Second choice:', '**Choice 2:**']) {
      for (const name of [rename.n, 'Parcel Ref']) {
        await assert.rejects(run([omitted, { ...rename, n: name }],
          `${latestAdvice}\n- Physical name: Key\n- ${label} “Parcel Ref”.\nC4: R1 verb phrases`), /Ambiguous rename C2/, `${provider}: ${label}, ${name}`);
      }
    }
  }
});

test('numbered add-column advice requires the exact field, type, nullability and existing table', async () => {
  const { WIRES } = require('../ai-providers');
  const job = preview(), question = 'Apply C1 only.';
  job.baseModel.e[0].n = 'Sales Order';
  const baseModel = job.baseModel;
  const baseline = structuredClone(baseModel);
  const advice = 'C1: Add nullable order_date DATE to Sales Order.\nC2: Add nullable status VARCHAR(20) to Sales Order.';
  const date = { op: 'addAttr', e: 'E1', ref: 'd', n: 'order_date', t: 'DATE', nn: false };
  const status = { op: 'addAttr', e: 'E1', ref: 's', n: 'status', t: 'VARCHAR(20)', nn: false };
  for (const [provider, model] of [['openai', 'gpt-4.1-mini'], ['openrouter', 'example/model']]) {
    const wire = WIRES[provider];
    const { proposalEnvelope } = wire.request(question, [], model, 'propose', question);
    const run = (ops, latestAdvice = advice) => {
      const content = JSON.stringify(proposalEnvelope ? { operations: ops } : ops);
      const { text } = wire.parse(200, JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }));
      return propose({ ...job, ...build(baseModel), allowNotes: true, proposalEnvelope, question, text, latestAdvice });
    };
    for (const [one, two] of [[{ ...date, item: 'C1' }, { ...status, item: 'C2' }], [date, status]]) {
      const { model: candidate, counts, omitted } = await run([one]);
      assert.equal(counts?.Additions, 1, `${provider} must review order_date, not omit it: ${omitted}`);
      const { id, ...column } = candidate.e[0].a.pop();
      assert.ok(id);
      assert.deepEqual(column, { n: 'order_date', t: 'DATE', pk: false, nn: false });
      assert.deepEqual(candidate, baseline);
      await assert.rejects(run([one, two]), /unselected recommendation/);
    }
    for (const change of [{ t: 'TEXT' }, { nn: true }, { pk: true }, { e: 'E2' }, { n: 'status' }, { d: 'Not selected.' }]) {
      await assert.rejects(run([{ ...date, ...change, item: 'C1' }]), /unselected recommendation/);
    }
    await assert.rejects(run([date, { ...date, ref: 'duplicate' }]), /unselected recommendation/);
    await assert.rejects(run([date], advice.replace('DATE to', 'DATE or TEXT to')), /unselected recommendation/);
    const required = advice.replace('Add nullable order_date', 'Add not null order_date');
    await assert.rejects(run([date], required), /unselected recommendation/);
    assert.equal((await run([{ ...date, nn: true }], required)).model.e[0].a.at(-1).nn, true);
    await assert.rejects(run([{ op: 'omitted' }, date]), /unselected|unknown operation/);
    assert.deepEqual(baseModel, baseline);
  }
});

test('an add-column selection in mixed legacy advice must clarify its prerequisites', async () => {
  const job = preview();
  const headings = 'C3: Source.Key description: "Reference".\nC4: Rename Source to Parent.\nC5: Add nullable recorded_on DATE to Source.';
  for (const note of ['C3 is required only for C4.', 'C3 is required for all changes.']) {
    const result = await propose({ ...job, allowNotes: true, question: 'Apply C5 only.', latestAdvice: `${headings}\n${note}`,
      text: JSON.stringify([{ op: 'addAttr', e: 'E1', ref: 'recorded', n: 'recorded_on', t: 'DATE', nn: false }]) });
    assert.ok(result.clarify);
    assert.equal(result.model, undefined);
  }
});

test('equivalent add-column headings bind the same exact selected field', async () => {
  const job = preview();
  const date = { op: 'addAttr', e: 'E1', ref: 'd', n: 'order_date', t: 'DATE', nn: false };
  for (const heading of ['C1: Add order_date (DATE, nullable) to Source.',
    '**C1 — Add `order_date` (DATE, nullable) to Source.**', '### C1\nAdd nullable order_date DATE to Source.']) {
    const run = (ops, advice = heading) => propose({ ...job, allowNotes: true, question: 'Apply C1 only',
      latestAdvice: `${advice}\nC2: Add nullable status TEXT to Source.`, text: JSON.stringify(ops) });
    for (const one of [date, { ...date, item: 'C1' }]) {
      const { model, counts } = await run([one]);
      assert.equal(counts?.Additions, 1, heading);
      assert.deepEqual(model.e[0].a.map(({ n, t, nn }) => [n, t, !!nn]).slice(-1), [['order_date', 'DATE', false]]);
      await assert.rejects(run([one, { ...date, ref: 's', n: 'status', t: 'TEXT' }]), /unselected/);
    }
    for (const change of [{ t: 'TEXT' }, { nn: true }, { e: 'E2' }, { n: 'status' }]) {
      await assert.rejects(run([{ ...date, ...change }]), /unselected/);
    }
    await assert.rejects(run([date], heading.replace('DATE', 'DATE or TEXT')), /unselected/);
    await assert.rejects(run([date], heading.replace(' to Source.', '.')), /unselected/);
  }
});

test('plain destinations are checked for choices before prose is trimmed', async () => {
  const job = preview();
  const run = (advice, n) => propose({ ...job, allowNotes: true, question: 'Apply C2 only',
    latestAdvice: `C2: Source.Key\nSuggested logical name: ${advice}`,
    text: JSON.stringify([{ op: 'renameAttr', a: 'E1.1', n }]) });
  assert.match((await run('Intake Token, the upstream identifier.', 'Intake Token')).renameConfirmation.omitted, /the upstream identifier/);
  assert.equal((await run('Intake Token (physical name unchanged).', 'Intake Token')).model.e[0].a[0].n, 'Intake Token');
  for (const choice of ['Intake Token, **or** “Legacy Token”.', 'Intake Token — and/or *Legacy Token*.',
    'Intake Token (recommended, or “Legacy Token”).']) {
    for (const name of ['Intake Token', 'Legacy Token']) {
      await assert.rejects(run(choice, name), { message: 'Ambiguous rename C2\tKey\tLegacy Token' });
    }
  }
});

test('rename choices are scoped to the whole numbered recommendation', async () => {
  const job = preview();
  const heading = '**C2 — Logical rename of Key:**';
  const run = (advice, n = 'Cargo Ref') => propose({ ...job, allowNotes: true, question: 'Apply C2 only',
    latestAdvice: `${heading}\n${advice}`, text: JSON.stringify([{ op: 'renameAttr', a: 'E1.1', n, item: 'C2' }]) });
  const single = 'Suggested logical name: “Cargo Ref” (recommended).';
  for (const advice of [
    `${single}\n- Alternative name: “Parcel Ref”.`,
    `${single}\n- Physical name: \`Key\`\n- Field d: “Source identifier.”\n\n- Or “Parcel Ref”.`,
    `${single}\n- Physical name: \`Key\`\n- **Logical name:** “Parcel Ref”.`,
    `${single}\n- Physical name: \`Key\`\n- Rename Key to “Parcel Ref”.`,
    `- Option 2 — rename to “Parcel Ref”.\n${single}`,
    `${single}\n- Rename to “Parcel Ref”.`,
    ...['and', '*and*', '***or***', '*and*/*or*'].map(connector => `“Cargo Ref” ${connector} “Parcel Ref”.`),
  ]) for (const n of ['Cargo Ref', 'Parcel Ref']) {
    await assert.rejects(run(advice, n), { message: 'Ambiguous rename C2\tKey\tParcel Ref' });
  }
  for (const advice of ['Suggested logical name: Cargo Ref (recommended or Parcel Ref).',
    '“Cargo Ref”, or keep the current name.', '“Cargo Ref” (or leave it as is).']) {
    for (const n of ['Cargo Ref', 'Parcel Ref']) await assert.rejects(run(advice, n), { message: 'Ambiguous rename C2' });
  }
  const control = `${single}\n- Physical name: \`Key\`\nC3: Rename Source\n- Alternative name: “Parcel Ref”.`;
  assert.deepStrictEqual((await run(control)).model.e[0].a[0], { ...job.baseModel.e[0].a[0], n: 'Cargo Ref', pn: 'Key' });
  assert.match((await run(`- **Physical name:** \`Key\`\n${single}\n- **Reason:** It is an external identifier.`)).renameConfirmation.omitted, /external identifier/);
  assert.equal((await run('**Logical name**: “Cargo Ref”.')).model.e[0].a[0].n, 'Cargo Ref');
  assert.equal((await run('Logical name:**Cargo Ref**.')).model.e[0].a[0].n, 'Cargo Ref');
});

test('unrelated follow-up advice does not compete with a selected rename', async () => {
  const job = preview();
  const run = (tail, n = 'Cargo Ref') => propose({ ...job, allowNotes: true, question: 'Apply C2 only',
    latestAdvice: `C2: Rename Source.Key to “Cargo Ref”.\n\n${tail}`,
    text: JSON.stringify([{ op: 'renameAttr', a: 'E1.1', n, item: 'C2' }]) });
  const followUps = ['Alternatively, I can draft descriptions.', 'Or ask about indexes.',
    '**Choose one:**\n- Draft descriptions.\n- Explain indexes.',
    'Choose one: draft descriptions or explain indexes.'];
  const results = await Promise.allSettled(followUps.map(tail => run(tail)));
  for (const [i, result] of results.entries()) {
    assert.equal(result.status, 'fulfilled', `${followUps[i]}: ${result.reason}`);
    assert.deepEqual(result.value.model.e[0].a[0], { ...job.baseModel.e[0].a[0], n: 'Cargo Ref', pn: 'Key' });
  }
  for (const tail of ['Alternatively, rename to “Parcel Ref”.', 'Alternatively, Parcel Ref.',
    'Choose one:\n- Cargo Ref\n- Parcel Ref', 'Choose one:\n- Draft descriptions.\n- Rename to “Parcel Ref”.',
    'Assumption: this is an external reference. If it is a legacy identifier, name it “Parcel Ref” instead.',
    `${followUps[0]}\nOption B: “Parcel Ref”.`, `${followUps[0]}\n“Parcel Ref”.`]) {
    for (const name of ['Cargo Ref', 'Parcel Ref']) await assert.rejects(run(tail, name), /Ambiguous rename C2/, tail);
  }
});

test('numbered edits bind physical aliases, Markdown destinations and exact labelled definitions', async () => {
  const job = preview(), [source] = job.baseModel.e;
  source.pn = 'source_table';
  source.a.push({ id: 'legacy', n: 'legacy_id', t: 'BIGINT' }, { id: 'stage', n: 'Stage Name', t: 'TEXT' });
  syncPhysical(job.baseModel);
  const edit = { op: 'setEntityDesc', e: 'E1', d: 'One row per intake.', item: 'C1' };
  const rename = { op: 'renameAttr', a: 'E1.2', n: 'Intake Code', item: 'C2' };
  const column = { op: 'setAttrDesc', a: 'E1.2', d: 'Upstream identifier.', item: 'C2' };
  const stage = { op: 'setAttrDesc', a: 'E1.3', d: 'Current state.', item: 'C3' };
  const advice = '**C1 — table description (source_table)**\n"One row per intake."\n\n**C2 — legacy_id (physical name kept)**\nLogical name: *Intake Code*.\nField d: "Upstream identifier."\n\n**C3 — Stage Name**\nConsider a domain.\nd: "Current state."';
  const run = (latestAdvice, ops) => propose({ ...job, ...build(job.baseModel), allowNotes: true,
    question: 'Apply C1 to C4', latestAdvice, text: JSON.stringify(ops) });
  const clean = advice.replace('legacy_id (physical name kept)', 'legacy_id')
    .replace('Field d: "Upstream identifier."', 'C4: Describe legacy_id.\nd: "Upstream identifier."');
  const control = advice.replace('C3 — Stage Name', 'C3 — Stage Name definition');
  for (const op of [edit, column, stage]) assert.equal((await run(control, [op])).counts.Descriptions, 1);
  assert.match((await run(advice, [edit, rename, column, stage])).clarify, /may depend on each other/);
  const { model } = await run(clean, [edit, rename, { ...column, item: 'C4' }, stage]);
  assert.equal(model.e[0].d, edit.d);
  assert.deepStrictEqual(model.e[0].a.slice(1).map(a => [a.n, a.pn, a.d]), [[rename.n, 'legacy_id', column.d], ['Stage Name', undefined, stage.d]]);
  for (const op of [edit, column, stage]) await assert.rejects(run(advice, [{ ...op, d: 'Not in the advice.' }]), /unselected/);
  await assert.rejects(run(advice.replace('*Intake Code*.', '*Intake Code*\nor *External Code*.'), [rename]), /Ambiguous rename C2/);
  job.baseModel.e.push({ id: 'other', n: 'source_table', a: [], x: 10, y: 10 });
  await assert.rejects(run(advice, [edit]), /unselected/);
});

test('numbered advice accepts a separate logical name and only the exact trailing question echo', async () => {
  const question = 'Apply C1 to C4. Keep physical names and keys unchanged.';
  const latestAdvice = ['C1: Description on Source', '"Inventory."', 'C2: Logical rename of Key',
    'Logical name: "Legacy Code".',
    'C3: Key definition', '"Source identifier."', 'C4: Verb phrases for R3',
    'Gap: no lines. C1–C4 are metadata or logical only.'].join('\n');
  const ops = [{ op: 'setEntityDesc', e: 'E1', d: 'Inventory.', item: 'C1' },
    { op: 'renameAttr', a: 'E1.1', n: 'Legacy Code', item: 'C2' },
    { op: 'setAttrDesc', a: 'E1.1', d: 'Source identifier.', item: 'C3' }];
  const run = (text, overrides) => propose({ ...preview(), allowNotes: true, question, latestAdvice, text, ...overrides });
  const json = JSON.stringify(ops);
  const sales = latestAdvice.replace('C2: Logical rename of Key\nLogical name: "Legacy Code".',
    '**C2 — Logical rename of Key:** logical name "Legacy Code" (physical name unchanged).');
  assert.equal((await run(json, { latestAdvice: sales })).model.e[0].a[0].n, 'Legacy Code');
  await assert.rejects(run(JSON.stringify([{ op: 'renameEntity', e: 'E1', n: 'Legacy Code', item: 'C2' }]),
    { latestAdvice: sales.replace('physical name unchanged', 'physical name unchanged on Source') }), /unselected/);
  const result = await run(`${json}\n\n${question}`);
  assert.equal(result.model.e[0].a[0].n, 'Legacy Code');
  assert.equal(result.model.e[0].a[0].pn, 'Key');
  assert.equal(result.model.e[0].a[0].pk, true);
  assert.match(result.omitted, /C4 verb phrases for R3/);
  const proposed = latestAdvice.replace('Logical name:', 'Proposed logical name:');
  assert.equal((await run(json, { latestAdvice: proposed })).model.e[0].a[0].n, 'Legacy Code');
  const bare = latestAdvice.replace('Logical name: "Legacy Code".', '“Legacy Code” (physical name unchanged).');
  assert.equal((await run(json, { latestAdvice: bare })).model.e[0].a[0].n, 'Legacy Code');
  const reflowed = latestAdvice
    .replace('C3: Key definition', '### C3: Key (integer primary key)')
    .replace('C4: Verb phrases for R3', 'C4: R3 (Source → Target)\nvp: "owns"; vc: "is owned by".');
  assert.match((await run(json, { latestAdvice: reflowed })).omitted, /C4 verb phrases for R3/);
  for (const tail of [' — source identifier.', '. Rename only if duplicates have been removed.']) {
    const held = await run(json, { latestAdvice: latestAdvice.replace('"Legacy Code".', `"Legacy Code"${tail}`) });
    assert.equal(held.model, undefined);
    assert.match(held.clarify, /may depend on each other/);
  }
  const offeredAlternative = latestAdvice.replace('"Legacy Code".', '"Legacy Code". If external, use "External Code" instead.');
  const partial = await run(json, { latestAdvice: offeredAlternative });
  assert.equal(partial.model.e[0].d, ops[0].d);
  assert.deepEqual(partial.model.e[0].a[0], { ...preview().baseModel.e[0].a[0], d: ops[2].d });
  assert.equal(partial.omitted, 'C4 verb phrases for R3. Chat cannot edit verb phrases; use the relationship editor.\nC2 offers more than one name. Say which name to use, for example: Rename Key to External Code.');
  await assert.rejects(run(JSON.stringify(ops.map(op => op.item === 'C3' ? { ...op, d: 'Unrelated text.' } : op)),
    { latestAdvice: reflowed }), /unselected/);
  const note = { omitted: 'C4: R3 verb phrases must be set in the relationship editor.' };
  assert.equal((await run(JSON.stringify([...ops, note]), { latestAdvice: reflowed })).assistantNote, note.omitted);
  await assert.rejects(run(JSON.stringify([note, ...ops, note])), /unselected/);
  await assert.rejects(run(JSON.stringify([...ops, { ...note, n: 'Unexpected' }])), /unselected/);
  for (const competing of ['“Legacy Code” or “External Code”.', '“Legacy Code”\n“External Code”', '“Legacy Code”\n\n“External Code”']) {
    const advice = bare.replace(/^“Legacy Code”.*/m, competing);
    const result = await run(json, { latestAdvice: advice });
    assert.equal(result.model.e[0].a[0].n, 'Key');
    assert.match(result.omitted, /C2 offers more than one name/);
    await assert.rejects(run(JSON.stringify([ops[1]]), { latestAdvice: advice }), /Ambiguous rename C2/);
  }
  await assert.rejects(run(json, { latestAdvice: proposed.replace('Proposed logical name:', 'Alternative logical name:') }), /unselected/);
  await assert.rejects(run(`${json}\n\n${question}\nextra`), /not JSON/);
  await assert.rejects(run(`${json}\nextra`), /not JSON/);
  await assert.rejects(run(`${JSON.stringify({ operations: ops })}\n\n${question}`, { proposalEnvelope: true }), /not JSON/);
  await assert.rejects(run(json, { latestAdvice: `${latestAdvice}\nC1: Describe Source again.` }), /Unmatched recommendation C1/);
  await assert.rejects(run(json, { latestAdvice: `${latestAdvice}\nC4: Document another relationship.` }), /Unmatched recommendation C4/);
  await assert.rejects(run(JSON.stringify(ops.map(op => op.item === 'C2' ? { ...op, n: 'External Code' } : op))), /unselected/);
  const conditional = latestAdvice.replace('Logical rename of Key', 'Rename Key to "External Code"');
  const mixed = await run(json, { latestAdvice: conditional });
  assert.equal(mixed.model.e[0].a[0].n, 'Key');
  assert.match(mixed.omitted, /C2 offers more than one name/);
});

test('a numbered blank build grounds compact advice and owner-qualified field refinements', async () => {
  const baseModel = { name: 'Blank', target: 'postgres', e: [], r: [], seq: { e: 0, r: 0 } };
  syncFks(baseModel);
  const question = 'Build C2 and C3 only. No MEMBER table. Store borrower details as text on Loan. Include ISBN, Title and Author on Book and due_on DATE on Loan. Use integer primary keys. Every Loan must reference one Book.';
  const latestAdvice = '- C1 Member: integer surrogate id primary key.\n- C2 Book: integer surrogate id primary key; ISBN as the natural alternate key, not null, unique.\n- C3 Loan: integer id primary key; book_id integer foreign key to Book, not null (each Loan requires a Book); due_on DATE — I assume nullable.';
  const table = (ref, n) => ({ op: 'addEntity', ref, n });
  const field = (e, n, t, flags = {}) => ({ op: 'addAttr', e, ref: `${e}_${n}`, n, t, ...flags });
  const ops = [table('book', 'Book'), table('loan', 'Loan'), field('book', 'id', 'INTEGER', { pk: true }),
    field('loan', 'id', 'INTEGER', { pk: true }), field('book', 'ISBN', 'TEXT', { nn: true }), field('book', 'Title', 'TEXT'),
    field('book', 'Author', 'TEXT'), field('loan', 'due_on', 'DATE'), field('loan', 'borrower_details', 'TEXT'),
    { op: 'addRel', p: 'book', c: 'loan', opt: false }];
  const run = (operations, q = question, earlierQuestion) => propose({ baseModel, ...build(baseModel), namespace: 'logical', allowNotes: true,
    question: q, earlierQuestion, latestAdvice, text: JSON.stringify(operations) });
  const { model } = await run(ops);
  assert.deepEqual(model.e.map(e => e.n), ['Book', 'Loan']);
  assert.deepEqual(model.e[0].a.map(a => a.n), ['id', 'ISBN', 'Title', 'Author']);
  assert.deepEqual(model.r.map(r => [r.p, r.c, r.opt]), [[model.e[0].id, model.e[1].id, false]]);
  assert.equal(model.e[1].a.find(a => a.n === 'due_on').t, 'DATE');
  await assert.rejects(run(ops, question.replace('C2 and C3', 'C1 and C2')), /selected table is also excluded/);
  for (const invalid of [table('member', 'Member'), field('loan', 'Author', 'TEXT'), field('loan', 'notes', 'TEXT')]) {
    await assert.rejects(run([...ops, invalid]), /unselected/);
  }
  for (const [n, change] of [['due_on', { t: 'TEXT' }], ['ISBN', { nn: false }]]) {
    await assert.rejects(run(ops.map(op => op.n === n ? { ...op, ...change } : op)), /unselected/);
  }
  await assert.rejects(run(ops.filter(op => op.n !== 'Title')), /lacks a listed field/);
  const current = question.replace('ISBN, Title and Author on Book and ', '');
  const clarification = 'Include ISBN, Title and Author on Book.';
  await assert.rejects(run(ops.filter(op => !['Title', 'Author'].includes(op.n)), current, clarification), /lacks a listed field\tBook\.Title$/);
  await assert.rejects(run(ops.filter(op => op.n !== 'due_on'), current, clarification), /lacks a listed field\tLoan\.due_on$/);
  await assert.rejects(run(ops, current, `${clarification} Include ${'x'.repeat(121)} on Book.`), { message: 'Proposal lacks a listed field' });
  assert.deepEqual((await run(ops, current, clarification)).model.e[0].a.map(a => a.n), ['id', 'ISBN', 'Title', 'Author']);
  await assert.rejects(run(ops.slice(0, -1)), /required relationship/);
});

test('a numbered build adds only selected tables, grounded columns and the directed link', async () => {
  const baseModel = { name: 'Blank', target: 'postgres', e: [], r: [], seq: { e: 0, r: 0 } };
  syncFks(baseModel);
  const job = { baseModel, ...build(baseModel), namespace: 'logical', allowNotes: true,
    question: 'Build C1 and C2 only. No MEMBER table. Store borrower details as text on Loan.',
    latestAdvice: '**C1 — BOOK**\n- `book_id integer pk; title text nn`\n**C2 — LOAN**\n- `loan_id integer pk; book_id fk→BOOK opt false; member_id fk→MEMBER`\n**C3 — MEMBER**' };
  const ops = [{ op: 'addEntity', ref: 'book', n: 'Book', item: 'C1' }, { op: 'addEntity', ref: 'loan', n: 'Loan', item: 'C2' },
    { op: 'addAttr', e: 'book', ref: 'bookKey', n: 'book_id', t: 'INTEGER', pk: true, item: 'C1' },
    { op: 'addAttr', e: 'loan', ref: 'loanKey', n: 'loan_id', t: 'INTEGER', pk: true, item: 'C2' },
    { op: 'addAttr', e: 'loan', ref: 'borrower', n: 'borrower_details', t: 'TEXT', item: 'C2' },
    { op: 'addRel', p: 'book', c: 'loan', item: 'C2' }];
  const run = operations => propose({ ...job, earlierQuestion: 'Every Loan must reference one Book. Use integer primary keys.', text: JSON.stringify(operations) });
  const { model } = await run(ops);
  const summaries = job.latestAdvice.replace('**C2 — LOAN**', '- Keys: pk book_id; alternate key isbn.\n**C2 — LOAN**')
    .replace('**C3 — MEMBER**', '- Links: Loan to Book, mandatory.\n**C3 — MEMBER**');
  const fromSummaries = operations => propose({ ...job, latestAdvice: summaries, earlierQuestion: 'Every Loan must reference one Book. Use integer primary keys.', text: JSON.stringify(operations) });
  assert.deepEqual((await fromSummaries(ops)).model.e.map(e => e.a.map(a => a.n)), model.e.map(e => e.a.map(a => a.n)));
  await assert.rejects(fromSummaries(ops.filter(op => op.ref !== 'bookKey')), /required integer/);
  const reordered = job.latestAdvice.replace('C1 — BOOK', 'C2 — BOOK').replace('C2 — LOAN', 'C3 — LOAN').replace('C3 — MEMBER', 'C1 — MEMBER');
  const bookOnly = ops.filter(op => ['book', 'bookKey'].includes(op.ref)).map(op => ({ ...op, item: 'C2' }));
  await assert.rejects(propose({ ...job, latestAdvice: reordered, text: JSON.stringify(bookOnly) }), /selected table is also excluded/);
  await assert.rejects(run(ops.slice(0, -1)), /required relationship/);
  for (const pk of ['bookKey', 'loanKey']) {
    await assert.rejects(run(ops.map(op => op.ref === pk ? { ...op, t: 'TEXT' } : op)), /unselected|required integer/);
    await assert.rejects(run(ops.filter(op => op.ref !== pk)), /required integer/);
  }
  assert.deepEqual(model.e.map(e => e.n), ['Book', 'Loan']);
  const [book, loan] = model.e;
  assert.ok(book.a[0].pk && loan.a[0].pk);
  assert.equal(loan.a[1].t, 'TEXT');
  assert.equal(loan.a[2].fk.ref, book.a[0].id);
  assert.deepEqual(model.r.map(({ p, c, card, opt }) => [p, c, card, opt]), [[book.id, loan.id, '1:N', false]]);
  const formatted = job.latestAdvice.replace('book_id integer pk; title text nn', 'book_id integer pk').replace('**C2 — LOAN**',
    '- `ISBN` text (13 digits), nn, uq; alternate key uk_book_isbn.\n- `Title`, `Author` — text, nn.\n**C2 — LOAN**');
  const columns = ['ISBN', 'Title', 'Author'].map(n => ({ op: 'addAttr', e: 'book', ref: n, n, t: 'TEXT', nn: true }));
  const runFormatted = extra => propose({ ...job, latestAdvice: formatted, text: JSON.stringify([...ops, ...extra]) });
  const withColumns = await runFormatted(columns);
  assert.deepEqual(withColumns.model.e[0].a.slice(1).map(a => [a.n, a.t, a.nn]), columns.map(a => [a.n, a.t, true]));
  const displayed = formatted.replace('**C1 — BOOK**', 'C1: BOOK — one item per title')
    .replace('**C2 — LOAN**', 'C2: LOAN — one row per lending')
    .replace('**C3 — MEMBER**', '- due_on date, nn\nC3: MEMBER — separate borrowers');
  const displayedJob = { ...job, latestAdvice: displayed, question: `${job.question} Include the listed title, author and isbn fields as shown.` };
  const date = { op: 'addAttr', e: 'loan', ref: 'date', n: 'due_on', t: 'DATE', nn: true };
  const fromDisplay = list => propose({ ...displayedJob, text: JSON.stringify(list) });
  const complete = [...ops, ...columns, date];
  const candidate = await fromDisplay(complete);
  assert.deepEqual(candidate.model.e[0].a.slice(1).map(a => a.n), ['ISBN', 'Title', 'Author']);
  for (const [separator, type] of [[' — ', 'DATE'], [': ', 'TIMESTAMP'], [' – ', 'DATE']]) {
    const job = { ...displayedJob, latestAdvice: displayed.replace('due_on date, nn', `\`due_on\`${separator}${type}, NOT NULL`) };
    const runTyped = t => propose({ ...job, text: JSON.stringify([...complete.slice(0, -1), { ...date, t }]) });
    assert.equal((await runTyped(type)).model.e[1].a.find(a => a.n === 'due_on').t, type);
    await assert.rejects(runTyped('TEXT'), /unselected/);
  }
  const omission = { op: 'omitted', d: 'Alternate keys cannot be set here.' };
  assert.equal((await fromDisplay([omission, ...complete])).assistantNote, omission.d);
  for (const invalid of [{ op: 'omitted' }, { ...omission, item: 'C3' }, { ...omission, d: '' }, { ...omission, d: 'x'.repeat(1001) }]) {
    await assert.rejects(fromDisplay([invalid, ...complete]), /unselected/);
  }
  assert.equal((await fromDisplay([...complete, omission])).assistantNote, omission.d);
  const array = JSON.stringify(complete);
  await assert.rejects(propose({ ...displayedJob, text: `${array}\n\n${array}` }), /not JSON/);
  await assert.rejects(fromDisplay(complete.filter(op => op.n !== 'Title')), /lacks a listed field/);
  await assert.rejects(fromDisplay(complete.filter(op => op.n !== 'borrower_details')), /lacks a requested text field/);
  await assert.rejects(fromDisplay([...complete.slice(0, -1), { ...date, t: 'TEXT' }]), /unselected/);
  await assert.rejects(propose({ ...displayedJob, latestAdvice: displayed.replace('- due_on date, nn', '- due_on date, nn\n- due_on text, nn'),
    text: array }), /unselected/);
  await assert.rejects(fromDisplay([...complete, { ...ops[4], ref: 'phone', n: 'borrower_phone' }]), /unselected/);
  await assert.rejects(propose({ ...displayedJob, latestAdvice: displayed.replace('- due_on date', '- borrower_name text nn\n- due_on date'),
    text: JSON.stringify([...complete, { ...ops[4], ref: 'borrowerName', n: 'borrower_name', nn: true }]) }), /unselected/);
  await assert.rejects(propose({ ...displayedJob, latestAdvice: displayed.replace('C1: BOOK', 'C1: MEMBER'), text: '[]' }), /also excluded/);
  await assert.rejects(runFormatted([{ ...columns[0], t: 'INTEGER' }]), /unselected/);
  await assert.rejects(runFormatted([{ ...columns[1], nn: false }]), /unselected/);
  for (const invalid of [{ op: 'addEntity', ref: 'member', n: 'Member', item: 'C1' },
    { ...ops[4], ref: 'memberId', n: 'member_id' }, { ...ops[4], ref: 'extra', n: 'unlisted' },
    { ...ops[5], p: 'loan', c: 'book' }, { ...ops[5], opt: true }]) {
    await assert.rejects(run([...ops, invalid]), /unselected recommendation/);
  }
});

test('a selected clarification preserves the replacement text constraint in both directions', async () => {
  const baseModel = { name: 'Blank', target: 'postgres', e: [], r: [], seq: { e: 0, r: 0 } };
  syncFks(baseModel);
  const book = 'C1: Book\n- book_id INTEGER pk';
  const loan = 'C2: Loan\n- loan_id INTEGER pk\n- book_id INTEGER fk to Book nn\n- due_on DATE nn';
  const latestAdvice = `${book}\n${loan}\n- member_id INTEGER fk to Member\nC3: Member`;
  const clarifiedAdvice = `${book}\n${loan}\n- borrower_name TEXT, nn\nC3: Choose one open-loan rule`;
  const question = 'Apply C1 and C2 only. No Member.';
  const ops = [
    { op: 'addEntity', ref: 'b', n: 'Book' }, { op: 'addEntity', ref: 'l', n: 'Loan' },
    { op: 'addAttr', ref: 'bid', e: 'b', n: 'book_id', t: 'INTEGER', pk: true },
    { op: 'addAttr', ref: 'lid', e: 'l', n: 'loan_id', t: 'INTEGER', pk: true },
    { op: 'addAttr', ref: 'due', e: 'l', n: 'due_on', t: 'DATE', nn: true },
    { op: 'addRel', p: 'b', c: 'l', opt: false },
  ];
  const run = (nn, overrides = {}) => propose({ baseModel, ...build(baseModel), namespace: 'logical', allowNotes: true,
    latestAdvice, clarifiedAdvice, question, earlierQuestion: 'Use borrower_name text on Loan instead of member_id.',
    text: JSON.stringify([...ops, { op: 'addAttr', ref: 'borrower', e: 'l', n: 'borrower_name', t: 'TEXT', nn }]), ...overrides });
  const borrower = result => result.model.e[1].a.find(a => a.n === 'borrower_name');
  assert.equal(borrower(await run(true)).nn, true);
  await assert.rejects(run(false));
  const explicit = { clarifiedAdvice: '', question: `${question} Require borrower_name TEXT NOT NULL on Loan as shown in C2.` };
  assert.equal(borrower(await run(true, explicit)).nn, true);
  await assert.rejects(run(false, explicit));
  const optional = { question: `${question} Use borrower_name TEXT nullable on Loan.` };
  assert.equal(borrower(await run(false, optional)).nn, false);
  await assert.rejects(run(true, optional));
  const displayedOptional = { clarifiedAdvice: clarifiedAdvice.replace('TEXT, nn', 'TEXT, nullable') };
  assert.equal(borrower(await run(false, displayedOptional)).nn, false);
  await assert.rejects(run(true, displayedOptional));
  await assert.rejects(run(true, { clarifiedAdvice: clarifiedAdvice.replace('C2: Loan', 'C3: Loan') }));
  const unresolved = { clarifiedAdvice: clarifiedAdvice.replace('TEXT, nn', 'TEXT, nullable or NOT NULL') };
  await assert.rejects(run(false, unresolved), /clarify/i);
  await assert.rejects(run(true, unresolved), /clarify/i);
  await assert.rejects(run(false, { question: `${question} Require borrower_name TEXT NOT NULL on Loan?` }), /clarify/i);
  for (const statement of ['Keep borrower_name nullable.', 'Keep borrower_name optional.', 'Do not make borrower_name mandatory.', 'borrower_name may be left blank.']) {
    for (const context of [{ question: `${question} ${statement}` }, { earlierQuestion: `Use borrower_name text on Loan. ${statement}` }]) {
      assert.equal(borrower(await run(false, context)).nn, false);
      await assert.rejects(run(true, context), /requested text nullability\tLoan\tborrower_name$/);
      assert.equal(borrower(await run(true, { ...context, question: `${question} Require borrower_name TEXT NOT NULL on Loan.` })).nn, true);
    }
  }
  const pending = { clarifiedAdvice: `${clarifiedAdvice}\nShould borrower_name be mandatory?` };
  await assert.rejects(run(true, pending), /Clarify replacement text nullability\tLoan\tborrower_name$/);
  for (const draft of [{ question: `${question}\nI have not decided if borrower_name must be filled in.` },
    { question: `${question}\nI have not decided if it must be filled in.` },
    { question: `${question}\nI have not decided if it must be filled in.`, earlierQuestion: 'Use borrower_name text on Loan. Keep borrower_name required.' },
    { clarifiedAdvice: `${clarifiedAdvice}\nMay borrower_name be left blank?` },
    { clarifiedAdvice: `${clarifiedAdvice}\nPlease confirm if borrower_name must be filled in.` },
    { clarifiedAdvice: clarifiedAdvice.replace('TEXT, nn', 'TEXT, nn\nPlease confirm if it must be filled in.') },
    { clarifiedAdvice: clarifiedAdvice.replace('TEXT, nn', 'TEXT, nn — pending your confirmation') }]) {
    for (const nn of [true, false]) await assert.rejects(run(nn, draft), /Clarify replacement text nullability\tLoan\tborrower_name$/);
    assert.equal(borrower(await run(true, { ...draft, question: `${question} Require borrower_name TEXT NOT NULL on Loan.` })).nn, true);
    assert.equal(borrower(await run(false, { ...draft, ...optional })).nn, false);
  }
  assert.equal(borrower(await run(true, { ...pending, question: `${question} Require borrower_name TEXT NOT NULL on Loan.` })).nn, true);
  assert.equal(borrower(await run(false, { ...pending, ...optional })).nn, false);

  const contextualAdvice = clarifiedAdvice.replace('TEXT, nn', 'TEXT, nn\nPlease confirm if it must be filled in.');
  const affirmative = 'For the borrower’s name, yes, it must be filled in.';
  const undecided = 'For the borrower’s name, I’m still deciding whether it must be filled in.';
  const reopened = 'Actually, I have not decided if it must be filled in.';
  const clarify = /Clarify replacement text nullability\tLoan\tborrower_name$/;
  const mismatch = /contradicts the requested text nullability\tLoan\tborrower_name$/;
  const context = (first, rest = question) => ({ clarifiedAdvice: contextualAdvice, question: `${first} ${rest}` });
  assert.equal(borrower(await run(true, context(affirmative))).nn, true);
  await assert.rejects(run(false, context(affirmative)), mismatch);
  const negative = context('For the borrower’s name, no, it can be left blank.');
  assert.equal(borrower(await run(false, negative)).nn, false);
  await assert.rejects(run(true, negative), mismatch);
  for (const nn of [true, false]) await assert.rejects(run(nn, context(undecided)), clarify);
  for (const nn of [true, false]) {
    const choice = `Keep borrower_name ${nn ? 'required' : 'optional'}.`;
    const opposite = `Keep borrower_name ${nn ? 'optional' : 'required'}.`;
    for (const followup of [reopened, 'Actually, should it be filled in?', 'Actually, is it required or optional?']) {
      for (const proposal of [true, false]) await assert.rejects(run(proposal, context(question, `${choice} ${followup}`)), clarify);
      assert.equal(borrower(await run(nn, context(question, `${followup} ${choice}`))).nn, nn);
    }
    const recovered = context(`${opposite} ${undecided} ${choice}`);
    assert.equal(borrower(await run(nn, recovered)).nn, nn);
    await assert.rejects(run(!nn, recovered), mismatch);
    for (const followup of ['is it required or optional?', 'should it be filled in?']) {
      const otherField = context(question, `${choice} For the due date, ${followup}`);
      assert.equal(borrower(await run(nn, otherField)).nn, nn);
      await assert.rejects(run(!nn, otherField), mismatch);
      for (const lead of ['For the borrower’s name', 'For clarity']) {
        const sameField = context(question, `${choice} ${lead}, ${followup}`);
        for (const proposal of [true, false]) await assert.rejects(run(proposal, sameField), clarify);
      }
    }
    assert.equal(borrower(await run(nn, { earlierQuestion: `Use borrower_name text on Loan. ${choice}`,
      question: `${question} Is the due date independent?` })).nn, nn);
  }
});

test('a bad operation or reference rejects the whole job', async () => {
  const job = preview(), before = structuredClone(job.baseModel);
  const ops = [{ op: 'renameEntity', e: 'E1', n: 'Changed' }];
  await assert.rejects(propose({ ...job, ops: [...ops, { op: 'unknown' }] }), /unknown operation/);
  for (const e of ['E99', 'source']) await assert.rejects(propose({ ...job, ops: [...ops, { ...ops[0], e }] }), /invalid reference/);
  assert.deepEqual(job.baseModel, before);
});

test('F1: about 1 MB of operations that would grow the model far beyond its size is refused, and the job is unchanged', async () => {
  const job = preview(), before = JSON.stringify(job.baseModel), ops = [{ op: 'addEntity', ref: 'top', n: 'Top' }];
  for (let i = 0; i < 249; i++) ops.push({ op: 'addAttr', e: 'top', ref: `k${i}`, n: 'k'.repeat(1000) + i, t: 'int', pk: true });
  const small = ops.length + 2;
  for (let i = 0; i < 124; i++) ops.push({ op: 'addEntity', ref: `c${i}`, n: `Child${i}`, d: 'd'.repeat(5800) }, { op: 'addRel', p: 'top', c: `c${i}` });
  const bytes = Buffer.byteLength(JSON.stringify(ops));
  assert.ok(ops.length <= 500 && bytes > 950_000 && bytes < 1_100_000, `${ops.length} ops, ${bytes} bytes`);
  await assert.rejects(propose({ ...job, ops }), /grows the model too much/);
  assert.ok((await propose({ ...job, ops: ops.slice(0, small) })).counts.Additions, 'the same names with one child fit');
  // The red team's original route: one huge key name copied into every child.
  ops[1].n = 'k'.repeat(1_000_000);
  await assert.rejects(propose({ ...job, ops: ops.slice(0, small) }), /n exceeds size limit/);
  assert.equal(JSON.stringify(job.baseModel), before);
});

test('the worker rejects governance edits, excluded targets and name collisions atomically', async () => {
  const job = preview(), before = JSON.stringify(job.baseModel);
  job.aliasMap.set('E2', 'private'); // even a mismatched receipt cannot widen the exclusion closure
  for (const [op, why] of [
    [{ op: 'addEntity', ref: 'new', n: 'New', sec: {} }, /unexpected field/],
    [{ op: 'addRel', p: 'E1', c: 'private' }, /invalid reference/],
    [{ op: 'addRel', p: 'E1', c: 'E2' }, /\/e\/private/],
    [{ op: 'renameEntity', e: 'E1', n: 'pRiVaTe' }, /\/e\/source\/n/],
  ]) await assert.rejects(propose({ ...job, ops: [{ op: 'renameEntity', e: 'E1', n: 'Changed' }, op] }), why);
  assert.equal(JSON.stringify(job.baseModel), before);
});

test('a deletion cannot alter an unseen index, alternate key, storage or linked concept', async () => {
  for (const field of ['idx', 'ak', 'st']) {
    const job = preview(), [source, hidden] = job.baseModel.e;
    hidden.a.push({ id: 'hidden-key', n: 'HiddenKey', t: 'int', pk: true });
    job.baseModel.r.push({ id: 'from-hidden', p: 'private', c: 'source', card: '1:N' });
    syncFks(job.baseModel);
    source[field] = field === 'st' ? { part: ['key'] } : [{ id: 'constraint', n: 'Constraint', cols: ['key', source.a[1].id] }];
    Object.assign(job, build(job.baseModel));
    await assert.rejects(propose({ ...job, ops: [{ op: 'delAttr', a: 'E1.1' }] }), new RegExp(`/e/source/${field}`));
  }
  const job = preview();
  job.baseModel.concepts = [{ id: 'concept', n: 'Source', e: 'source', x: 0, y: 0 }];
  syncConcepts(job.baseModel);
  await assert.rejects(propose({ ...job, ops: [{ op: 'renameEntity', e: 'E1', n: 'Changed' }] }), /\/concepts\/0\/n/);
});

test('an entity with indexes or alternate keys can be deleted only when every key is visible', async () => {
  const remove = (field, keys) => {
    const job = preview(), [source, hidden] = job.baseModel.e;
    hidden.a.push({ id: 'hidden-key', n: 'HiddenKey', t: 'int' });
    source[field] = keys;
    Object.assign(job, build(job.baseModel));
    return propose({ ...job, ops: [{ op: 'delEntity', e: 'E1' }] });
  };
  const key = { id: 'k', n: 'K', cols: ['key'] };
  for (const field of ['idx', 'ak']) {
    for (const keys of [[], [key]]) {
      const { model, counts } = await remove(field, keys);
      assert.deepEqual(model.e.map(e => e.id), ['private']);
      assert.equal(counts.Deletions, 2); // entity and its column
    }
    for (const [bad, at] of [[{ ...key, cols: ['key', 'hidden-key'] }, 'k'], [{ ...key, st: { ts: 'fast' } }, 'k/st'], [{ ...key, zz: 1 }, 'k/zz']])
      await assert.rejects(remove(field, [key, { ...bad, id: 'k2' }]), new RegExp(`/e/source/${field}/${at.replace('k', 'k2')}$`));
  }
});

test('invalid descriptions and unresolved recursive FKs never return review rows', async () => {
  const job = preview();
  await assert.rejects(propose({ ...job, ops: [{ op: 'setEntityDesc', e: 'E1', d: 'GO' }] }), /Invalid proposal model:/);
  await assert.rejects(propose({ ...job, ops: [{ op: 'addRel', p: 'E1', c: 'E1' }] }), /recursive/i);
});

test('500 operations fit; 501 reject', async () => {
  const job = preview(), op = { op: 'renameEntity', e: 'E1', n: 'Changed' };
  const ops = Array(500).fill(op);
  assert.equal((await propose({ ...job, ops })).model.e[0].n, 'Changed');
  await assert.rejects(propose({ ...job, ops: [...ops, op] }), /at most 500/);
});

test('a deletion can trim a sent index and remove a sent alternate key, but not their storage', async () => {
  const job = preview(), [source] = job.baseModel.e;
  source.a.push({ id: 'col', n: 'Col', t: 'int' });
  source.a[0].pk = false; // deleting a primary key column is refused
  source.idx = [{ id: 'ix', n: 'IX', cols: ['key', 'col'] }];
  source.ak = [{ id: 'ak', n: 'AK', cols: ['key', 'col'] }];
  const { model, groups } = await propose({ ...job, ...build(job.baseModel), ops: [{ op: 'delAttr', a: 'E1.1' }] });
  assert.deepEqual(model.e[0].idx[0].cols, ['col']);
  assert.deepEqual(model.e[0].ak, []);
  assert.ok(groups.flatMap(g => g.rows).some(row => row.path.startsWith('/e/source/idx/')));
  source.ak[0].st = { part: ['key'] };
  await assert.rejects(propose({ ...job, ...build(job.baseModel), ops: [{ op: 'delAttr', a: 'E1.1' }] }), /\/e\/source\/ak\/ak\/st/);
});

test('an included parent cannot rename a generated FK on an excluded child', async () => {
  const job = preview();
  job.baseModel.r.push({ id: 'link', p: 'source', c: 'private', card: '1:N' });
  syncFks(job.baseModel);
  await assert.rejects(propose({ ...job, ops: [{ op: 'renameAttr', a: 'E1.1', n: 'Changed' }] }), /\/e\/private\/a\/.+\/n/);
});

test('a sent relationship deletion reports its generated FK removal before a rename', async () => {
  const job = preview();
  job.baseModel.e.push({ id: 'child', n: 'Child', x: 0, y: 0, a: [] });
  job.baseModel.r.push({ id: 'link', p: 'source', c: 'child', card: '1:N' });
  syncFks(job.baseModel);
  const { model, groups, counts } = await propose({ ...job, ...build(job.baseModel), ops: [
    { op: 'delRel', r: 'R1' }, { op: 'renameAttr', a: 'E1.1', n: 'Changed' },
  ] });
  assert.equal(model.r.length, 0);
  assert.equal(model.e[2].a.length, 0);
  assert.deepEqual(groups[0].rows.map(r => r.kind), ['a', 'r']);
  assert.deepEqual([counts.Deletions, counts.Renames], [2, 1]);
});

test('excluded entities and unsent text are byte-identical on the classified fixture', async () => {
  const baseModel = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, 'fixtures/ai/classified.model')));
  syncFks(baseModel); syncConcepts(baseModel); syncPhysical(baseModel);
  const { aliasMap, sentText } = build(baseModel);
  const { model } = await propose({ baseModel, aliasMap, sentText, namespace: 'logical',
    ops: [{ op: 'renameEntity', e: 'E1', n: 'Changed' }] });
  const expected = structuredClone(baseModel);
  expected.e.find(e => e.id === aliasMap.get('E1')).n = 'Changed';
  assert.equal(JSON.stringify(model), JSON.stringify(expected));
});

test('only the logical preview namespace and a root model are accepted', async () => {
  const job = preview();
  for (const namespace of [undefined, 'physical']) await assert.rejects(propose({ ...job, namespace, ops: [] }), /logical/i);
  await assert.rejects(propose({ ...job, baseModel: mountOwned(job.baseModel), ops: [] }), /logical/i);
});

test('existing descriptions require exact preview paths, including after an excluded row', async () => {
  const job = preview();
  job.baseModel.e.reverse();
  job.baseModel.e[1].d = 'Unsent entity text';
  job.baseModel.e[1].a[0].d = 'Unsent column text';
  const before = JSON.stringify(job.baseModel);
  const edit = { op: 'setEntityDesc', e: 'E1', d: 'Edited' };
  await assert.rejects(propose({ ...job, ops: [edit] }), /\/e\/source\/d/);
  await assert.rejects(propose({ ...job, sentText: new Set(['M.e[0].d']), ops: [edit] }), /\/e\/source\/d/);
  const { model, counts } = await propose({ ...job, sentText: new Set(['M.e[1].d']), ops: [edit] });
  assert.equal(model.e[1].d, 'Edited');
  assert.equal(JSON.stringify(model.e[0]), JSON.stringify(job.baseModel.e[0]));
  assert.equal(JSON.stringify(model.e[1].a), JSON.stringify(job.baseModel.e[1].a));
  assert.equal(counts.Descriptions, 1);
  assert.equal(JSON.stringify(job.baseModel), before);
});

test('provider text: reserved keys, depth and size are refused; brackets inside strings do not count as depth', async () => {
  const job = preview(), run = text => propose({ ...job, text });
  for (const key of ['__proto__', 'constructor', 'prototype', '\\u005f_proto__']) await assert.rejects(run(`[{"${key}":1}]`), /reserved key/);
  await assert.rejects(run('['.repeat(65) + ']'.repeat(65)), /too deep/);
  await assert.rejects(run('[]' + ' '.repeat(2 * 1024 * 1024 - 1)), /exceeds 2 MB/);
  const text = JSON.stringify([{ op: 'addEntity', ref: 'new', n: 'New', d: 'a\\"' + '['.repeat(100) }, { op: 'addAttr', e: 'new', ref: 'new.1', n: 'id', t: 'int' }]);
  assert.equal((await run(text)).model.e.at(-1).d, JSON.parse(text)[0].d);
});

test('a new key on an entity with an existing recursive relationship is refused; a gap that was already open is not', async () => {
  const job = preview(), [source] = job.baseModel.e;
  job.baseModel.r.push({ id: 'self', p: 'source', c: 'source', card: '1:N' });
  assert.deepEqual(syncFks(job.baseModel).map(p => p.key), ['key']);
  Object.assign(job, build(job.baseModel));
  const rename = { op: 'renameEntity', e: 'E1', n: 'Changed' }, addKey = { op: 'addAttr', e: 'E1', ref: 'k2', n: 'Key2', t: 'int', pk: true };
  assert.equal((await propose({ ...job, ops: [rename] })).counts.Renames, 1);
  await assert.rejects(propose({ ...job, ops: [addKey] }), /recursive foreign key at \/r\/self/);
  source.a.push({ id: 'parent-key', n: 'ParentKey', t: 'int', fk: { rel: 'self', ref: 'key', role: 'ParentKey' } });
  assert.deepEqual(syncFks(job.baseModel), []);
  Object.assign(job, build(job.baseModel));
  await assert.rejects(propose({ ...job, ops: [addKey] }), /recursive foreign key at \/r\/self/);
  assert.equal((await propose({ ...job, ops: [{ ...addKey, pk: false }] })).counts.Additions, 1);
});

test('a described key reaches the child as a copy, whether the key or the relationship is new', async () => {
  const job = preview(), d = 'Sales area';
  job.baseModel.e.push({ id: 'child', n: 'Child', x: 2, y: 2, a: [] });
  job.baseModel.r.push({ id: 'rel', p: 'source', c: 'child', card: '1:N' });
  job.baseModel.e[0].ak = [{ id: 'ak', n: 'AK', cols: ['key'] }]; // widening a key is refused unless the old one stays unique
  syncFks(job.baseModel);
  Object.assign(job, build(job.baseModel));
  const addKey = { op: 'addAttr', e: 'E1', ref: 'area', n: 'Area', t: 'int', pk: true, d };
  const { model: after } = await propose({ ...job, ops: [addKey] });
  assert.equal(after.e[2].a.find(a => a.fk.ref !== 'key').d, d);

  // an existing description that the preview did not send is copied too
  Object.assign(job.baseModel.e[0].a[0], { d, note: 'Local note' });
  const linked = await propose({ ...job, ops: [{ op: 'addEntity', ref: 'dest', n: 'Destination' }, { op: 'addRel', p: 'E1', c: 'dest' }] });
  assert.equal(linked.model.e.at(-1).a[0].d, d);
  assert.equal(linked.model.e.at(-1).a[0].note, 'Local note');
});
