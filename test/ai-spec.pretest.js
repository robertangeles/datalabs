const test = require('node:test'), assert = require('node:assert/strict');
const { createAiAdmission } = require('../ai-admission'), { createAiSessions } = require('../ai-sessions');
const spec = { text: 'A Reef has a code.\nCodes are unique.', thread: [], id: 'one' };
const model = { name: 'Sea', target: 'postgres', e: [], r: [] };
const { syncFks, syncConcepts, syncPhysical } = require('../model');
syncFks(model); syncConcepts(model); syncPhysical(model);
const request = { provider: 'local', modelName: 'test', mode: 'propose', namespace: 'logical', question: 'Build it', model, spec };
function setup(reply) {
  const rows = [], calls = [], server = { host: '127.0.0.1', port: 8888 };
  const audit = { append: async row => { rows.push(row); return { ok: true }; } };
  const admission = createAiAdmission({ audit, localServer: () => server, binding: async () => server,
    send: async (_, wire) => { calls.push(wire.body); return { status: 200, bodyText: JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply || [
      { why: [{ source: 'A Reef has a code.', reason: 'Use Reef for the site' }, { source: '', reason: 'Synthetic key' }], gaps: [{ source: 'Codes are unique.', reason: 'Unique rule' }] },
      { op: 'addEntity', ref: 'reef', n: 'Reef' }, { op: 'addAttr', e: 'reef', ref: 'id', n: 'id', t: 'int', pk: true },
    ]) } }] }) }; } });
  const api = createAiSessions({ admission, audit });
  return { api, calls, rows, server, preview: extra => api.preview('doc', { ...request, ...extra }) };
}
test('a document is not ordinary Local consent; bind source and destination, no source history or log', async () => {
  const { api, calls, rows, preview, server } = setup();
  const blank = await preview({ spec: undefined, mode: 'ask' });
  await api.send('doc', blank.previewId);
  const p = await preview();
  assert.match(p.body, /A Reef has a code/); assert.ok(!p.approved && !p.firstLocal);
  const review = await api.send('doc', p.previewId);
  assert.equal(calls[1], p.body); assert.ok(review.proposalId, review.error);
  assert.deepEqual(review.trace.why, [{ line: 0, reason: 'Reef.id: int · primary key · required', unverified: true }]);
  assert.deepEqual(review.trace.gaps, [{ line: 2, reason: 'Unique rule' }]);
  assert.ok((await preview()).approved); assert.ok(!(await preview({ spec: { ...spec, text: 'Changed.' } })).approved);
  assert.doesNotMatch((await preview({ provider: 'openai', spec: undefined })).body, /Reef|Synthetic key/);
  assert.doesNotMatch(JSON.stringify(rows), /Reef|Synthetic key/);
  const pending = await preview(); server.port++;
  assert.ok((await api.send('doc', pending.previewId)).error); assert.equal(calls.length, 2);
  server.host = '192.0.2.1'; assert.ok((await preview()).error);
});
test('an unrelated new link never authorises dropping an existing relationship', async () => {
  const { api, preview } = setup([{ why: [{ line: 1, reason: 'Change link' }] }, { op: 'delRel', r: 'R1' }, { op: 'addRel', p: 'E2', c: 'E3' }]);
  const base = { name: 'Shop', target: 'postgres', e: ['A','B','C'].map(id => ({ id, n: id, a: [{ id: id+'k', n: id+'key', t: 'INT', pk: true }] })),
    r: [{ id: 'ab', p: 'A', c: 'B', opt: false, card: '1:N' }] };
  syncFks(base); syncConcepts(base); syncPhysical(base);
  const p = await preview({ model: base }); assert.ok(p.previewId);
  const result = await api.send('doc', p.previewId); assert.match(result.error, /not usable as a change/); assert.ok(!result.proposalId);
});
test('a document exception is not a user decision', async () => {
  const { api, preview } = setup([{ why: [{ line: 2, reason: 'Your decision: optional.' }] }, { op: 'addEntity', ref: 'q', n: 'Dive' }]);
  const p = await preview({ spec: { ...spec, text: 'Each Dive must reference exactly one Reef.\nException: a Dive may have no Reef assigned.' } });
  const result = await api.send('doc', p.previewId);
  assert.ok(!result.proposalId && result.trace.question); assert.deepEqual(result.trace.why.map(w => w.line), [1, 2]);
  assert.doesNotMatch(JSON.stringify(result.trace), /your decision/i);
});
test('resolve exact requirements after clarification; reject catalog aliases and unrelated scheduling citations', async () => {
  const required = 'R3. Each Firing must reference exactly one Kiln.', optional = 'R4. Scheduling exception: a Firing may have no Kiln assigned.';
  const text = `# Shop\nR1. Kiln label\nR2. Firing peak\n${required}\n${optional}\nR5. Unique label and positive peak`;
  const { api, preview } = setup([{ why: [
    { line: 3, source: required, reason: 'R3: mandatory FK' }, { source: optional, reason: 'Your decision: nullable FK' },
    { source: required, reason: 'R1 stays mandatory' }, { line: 3, reason: 'Mandatory FK' }, { source: 'Kiln', reason: 'Ambiguous' },
    { source: optional, reason: 'Mandatory FK' }], gaps: [{ line: 5, source: 'Unique label and positive peak', reason: 'Unique label' },
    { source: optional, reason: 'Unique label' }, { source: optional, reason: 'Check peak_c greater than zero' }] }]);
  const p = await preview({ question: 'Use R4.', spec: { ...spec, text, thread: [{ user: 'Build' }] } });
  const { trace } = await api.send('doc', p.previewId);
  assert.deepEqual(trace.why.slice(0, 2).map(w => w.line), [4, 5]); assert.equal(trace.gaps[0].line, 6);
  assert.ok([...trace.why.slice(2), ...trace.gaps.slice(1)].every(w => !w.line && w.unverified));
  assert.equal(trace.why[2].reason, 'Reason hidden: its source did not match the document.');
  assert.deepEqual(trace.missing, [2, 3]);
});
test('a mandatory FK needs evidence for this pair and cardinality, not a scheduling rule', async () => {
  const lines = ['Each Firing records a scheduled start date.', 'Each Firing must reference exactly one Kiln.',
    'Each Firing must reference exactly one Operator.', 'Each Firing may have no Kiln assigned.'];
  const why = lines.map(source => ({ source, reason: 'The Firing-to-Kiln FK is mandatory.' }));
  why.push({ source: lines[1], reason: 'Your decision: R9 overrides R3.' });
  const { api, preview } = setup([{ why }]);
  const p = await preview({ question: 'Use the mandatory rule.', spec: { ...spec, text: lines.join('\n'), thread: [{ user: 'Build' }] } });
  const { trace } = await api.send('doc', p.previewId);
  assert.deepEqual(trace.why.map(w => w.line), [0, 2, 0, 0, 0]);
  assert.equal(trace.why[4].reason, 'Your decision: Reason hidden: its source did not match the document.');
  assert.deepEqual(trace.missing, [1, 3, 4]);
});
test('cite the many side separately from a clarified nullable FK and preserve the parent and child', async () => {
  const many = 'A Kiln may have zero or many Firings. Each Firing must reference exactly one Kiln.';
  const exception = 'A Firing may have no Kiln assigned.';
  const why = [{ source: many, reason: 'Kiln 1:N Firing, not a bridge.' },
    { source: exception, reason: 'Your decision: nullable FK permits scheduling.' },
    { source: many, reason: 'Your decision: nullable FK permits scheduling.' }];
  const { api, preview } = setup([{ why }, ...['Kiln', 'Firing'].flatMap(n => [
    { op: 'addEntity', ref: n, n }, { op: 'addAttr', e: n, ref: n+'Id', n: n+'_id', t: 'INT', pk: true }]),
    { op: 'addRel', p: 'Kiln', c: 'Firing', opt: true, card: '1:N' }]);
  const p = await preview({ question: 'Allow unassigned firings.', spec: { ...spec, text: many+'\n'+exception, thread: [{ user: 'Build' }] } });
  const result = await api.send('doc', p.previewId);
  assert.ok(result.proposalId, result.error); assert.deepEqual(result.trace.why.map(w => w.line), [0, 0, 2]);
  assert.equal(result.trace.why[2].manyLine, 1);
  assert.match(result.trace.why[2].reason, /zero or one Kiln per Firing/);
});
test('Why: ground a combined decision in the chosen exception and the separate many rule', async () => {
  const text = 'R1. Kiln has a primary key.\nR3. A Kiln may have zero or many Firings. Each Firing must reference exactly one Kiln.\nR4. A Firing may have no Kiln assigned.';
  const model = { name: 'Studio', target: 'postgres', e: ['Kiln', 'Firing'].map(id => ({ id, n: id, a: [{ id: id+'k', n: id+'key', t: 'INT', pk: true }] })),
    r: [{ id: 'kf', p: 'Kiln', c: 'Firing', opt: true, card: '1:N' }] };
  syncFks(model); syncConcepts(model); syncPhysical(model);
  const { api, preview } = setup([{ why: [
    { source: '', reason: 'Your decision: optional 1:N from Kiln to Firing; nullable kiln_id records unassigned Firings without a second table.' },
    { source: 'Kiln has a primary key.', reason: 'Kiln identifies itself by kiln_id, so no assignment table is needed.' }] }]);
  const p = await preview({ model, question: 'Why this relationship?', spec: { ...spec, text, thread: [{ user: 'Use R4. Allow unassigned firings.' }] } });
  const { trace } = await api.send('doc', p.previewId);
  assert.equal(trace.why[0].line, 3); assert.equal(trace.why[0].manyLine, 2);
  assert.match(trace.why[0].reason, /Only the one-to-many part/);
  assert.equal(trace.why[1].line, 0); assert.deepEqual(trace.missing, [1]);
});
test('Why uses the accepted parent minimum even when an uncited bridge argument contradicts it', async () => {
  const many = 'R3. A Kiln may have zero or many Firings. Each Firing must reference exactly one Kiln via kiln_id.';
  const exception = 'R4. Scheduling exception: a Firing may have no Kiln assigned.';
  const key = 'R2. Firing has firing_id INTEGER primary key.';
  for (const opt of [true, false]) {
    const base = { ...model, e: ['Kiln', 'Firing'].map(id => ({ id, n: id, a: [{ id: id+'k', n: id+'_id', t: 'INT', pk: true }] })),
      r: [{ id: 'kf', p: 'Kiln', c: 'Firing', opt, card: '1:N' }] };
    syncFks(base); syncConcepts(base); syncPhysical(base);
    const mandatory = 'Exactly one kiln per firing is a single FK; a bridge would permit several kilns and add a join.';
    const { api, preview } = setup([{ why: [
      { source: many, reason: mandatory }, { source: '', reason: mandatory },
      { source: key, reason: 'firing_id identifies each firing alone.' },
      ...(opt ? [{ source: exception, reason: 'Nullable kiln_id on Firing records unassigned firings.' }] : [])] }]);
    const p = await preview({ model: base, question: 'Why did you choose this relationship rather than a separate assignment table?',
      spec: { ...spec, text: [key, many, exception].join('\n'), thread: [{ user: opt ? 'Use R4. Allow unassigned firings.' : 'Use R3.' }] } });
    const { trace, proposalId } = await api.send('doc', p.previewId);
    assert.ok(!proposalId); assert.ok(trace.why.some(w => w.line === 1));
    const reasons = trace.why.map(w => w.reason).join('\n');
    if (opt) {
      assert.doesNotMatch(reasons, /exactly one|mandatory/i);
      assert.ok(trace.why.some(w => w.line === 3 && /zero or one kiln per firing/i.test(w.reason)));
      assert.match(reasons, /bridge|assignment table/i);
    } else {
      assert.equal(trace.why[0].line, 2);
      assert.match(trace.why[0].reason, /exactly one kiln per firing.*required foreign key/is);
      assert.doesNotMatch(reasons, /nullable|unassigned|optional/i);
    }
  }
});
test('Why and Gaps use saved cardinality, not the wording or citation of a generated claim', async () => {
  const required = 'R3. Each Firing must reference exactly one Kiln.';
  const optional = 'R4. A Firing may have no Kiln assigned.';
  const label = 'R5. Kiln labels are unique.';
  for (const opt of [true, false]) {
    const base = { ...model, e: ['Kiln', 'Firing'].map(id => ({ id, n: id, a: [{ id: id+'k', n: id+'_id', t: 'INT', pk: true }] })),
      r: [{ id: 'kf', p: 'Kiln', c: 'Firing', opt, card: '1:N' }] };
    syncFks(base); syncConcepts(base); syncPhysical(base);
    const claims = opt ? ['Every firing references a single kiln.', 'A firing cannot exist without its kiln.', 'The FK always has a value.']
      : ['A firing can exist without a kiln.', 'The FK may be omitted.', 'Firing can leave kiln_id blank.'];
    claims.push(opt ? 'It can never be left blank.' : 'It can be left blank.');
    claims.push(opt ? 'Each Firing needs a Kiln.' : 'A Firing can have zero Kilns.');
    claims.push(opt ? 'Every Firing always has a Kiln.' : 'A Firing may lack a Kiln.');
    if (!opt) claims.push('A Kiln is not compulsory.');
    const items = claims.map((reason, i) => ({ source: ['', required, optional][i] ?? '', reason }));
    const other = { source: label, reason: 'Kiln labels must be unique.' };
    const attribute = { source: 'R2. Firing has required peak_c INTEGER.', reason: 'peak_c describes one Firing, not the Kiln, so it is stored on Firing.' };
    const history = { source: '', reason: 'History of which Kiln each Firing used before reassignment is not stored.' };
    const retention = { source: 'R6. Retention period is undecided.', reason: 'Kiln assignment history for each Firing has no retention policy.' };
    const field = { ...attribute, reason: 'peak_c describes a single Firing, not the Kiln, so it is stored on Firing.' };
    const past = { source: '', reason: 'History of which Kiln was assigned to each Firing is not stored.' };
    const log = { source: required, reason: 'Only the current kiln is stored; no assignment history, effective dates, or reassignment log is specified.' };
    const { api, preview } = setup([{ why: [...items, other, attribute, field], gaps: [...items, other, history, retention, past, log] }]);
    const p = await preview({ model: base, question: 'Why is peak_c on Firing rather than on Kiln?',
      spec: { ...spec, text: [required, optional, label, attribute.source, retention.source].join('\n'), thread: [{ user: 'Build it.' }] } });
    const { trace } = await api.send('doc', p.previewId);
    assert.ok(trace.why.some(w => w.line === 4 && w.reason === attribute.reason));
    assert.ok(trace.gaps.some(w => w.line === 0 && w.reason === history.reason));
    assert.ok(trace.gaps.some(w => w.line === 5 && w.reason === retention.reason));
    assert.ok(trace.why.some(w => w.line === 4 && w.reason === field.reason));
    assert.ok(trace.gaps.some(w => w.line === 0 && w.reason === past.reason));
    assert.ok(trace.gaps.some(w => w.line === 0 && w.reason === log.reason));
    assert.ok(trace.replacedWhy && trace.replacedGaps);
    for (const view of [trace.why, trace.gaps]) {
      assert.ok(!view.some(w => claims.includes(w.reason)));
      assert.ok(view.some(w => w.line === 3 && w.reason === other.reason));
    }
    assert.equal(trace.why[0].line, opt ? 2 : 1);
    assert.match(trace.why[0].reason, opt ? /zero or one kiln per firing/i : /exactly one kiln per firing/i);
  }
});

test('mixed relationship replies cannot swallow requested field placement or assignment history', async () => {
  const field = 'R2. Firing has firing_id INTEGER primary key and required peak_c INTEGER.';
  const rule = 'R3. Each Firing must reference exactly one Kiln.';
  const base = { ...model, e: ['Kiln', 'Firing'].map(id => ({ id, n: id, a: [{ id: id+'k', n: id+'_id', t: 'INT', pk: true }] })),
    r: [{ id: 'kf', p: 'Kiln', c: 'Firing', opt: false, card: '1:N' }] };
  base.e[1].a.push({ id: 'temp', n: 'peak_c', t: 'INT' });
  syncFks(base); syncConcepts(base); syncPhysical(base);
  const { api, preview } = setup([{ why: [{ source: field, reason: 'Firing stores peak_c and its Kiln FK is optional.' }],
    gaps: [{ source: '', reason: 'The nullable FK cannot record reassignment history.' }] }]);
  const p = await preview({ model: base, question: 'Why is peak_c on Firing rather than on Kiln? Explain the saved relationship. What history is missing before reassignment?',
    spec: { ...spec, text: [field, rule, 'R5. peak_c must be positive.'].join('\n'), thread: [{ user: 'Build it.' }] } });
  const { trace } = await api.send('doc', p.previewId);
  assert.doesNotMatch(JSON.stringify(trace), /nullable|optional/);
  assert.ok(trace.why.some(w => w.line === 1 && /peak_c.*Firing/.test(w.reason)));
  assert.ok(trace.gaps.some(w => !w.line && /history/i.test(w.reason)));
  assert.deepEqual(trace.missing, [3]);
});

test('Why after an unusable clarification distinguishes document rules from an empty model', async () => {
  const source = 'R3. Each Firing must reference exactly one Kiln.';
  const claim = { source: '', reason: 'Your decision: Firing requires kiln; physically the FK stays NOT NULL.' };
  const { api, preview } = setup([{ why: [{ source, reason: 'Firing belongs to one kiln; a 1:N FK expresses that.' }, claim], gaps: [claim] }]);
  const p = await preview({ question: 'Why this relationship?', spec: { ...spec, text: source, thread: [{ user: 'Build it' }] } });
  const { trace, proposalId } = await api.send('doc', p.previewId);
  assert.ok(!proposalId);
  assert.doesNotMatch(JSON.stringify(trace), /stays NOT NULL|belongs to|Your decision/);
  assert.equal(trace.why[0].line, 1);
  assert.ok(trace.noRelationship);
});

test('empty relationship answers show only document evidence, regardless of provider phrasing', async () => {
  const source = 'R3. Each Firing must reference exactly one Kiln.';
  const context = 'R6. Retention period is undecided.';
  const claims = [{ source, reason: 'In the saved model, every Firing always has a Kiln.' },
    { source: '', reason: 'They are inseparable on the diagram.' },
    { source: context, reason: 'The diagram enforces the association.' }];
  for (const question of ['Why this relationship?', 'How are Kiln and Firing connected?']) {
    const uncited = { ...claims[0], source: '' };
    const { api, preview } = setup([{ why: [...claims, uncited], gaps: [...claims.slice(1), uncited] }]);
    const p = await preview({ question, spec: { ...spec, text: source + '\n' + context, thread: [{ user: 'Use R3.' }] } });
    const { trace, proposalId } = await api.send('doc', p.previewId);
    assert.ok(!proposalId && trace.noRelationship);
    assert.deepEqual([...trace.why, ...trace.gaps].map(w => w.line), [1, 2]);
    assert.doesNotMatch(JSON.stringify(trace), /always has|inseparable|enforces/);
  }
});

test('empty model retains the chosen passage even if the answer has no citation', async () => {
  const text = 'R4. A Firing may have no Kiln assigned.';
  const { api, preview } = setup([{ why: [{ source: '', reason: 'The diagram already shows them together.' }] }]);
  const p = await preview({ question: 'Can you explain the design?', spec: { ...spec, text, thread: [{ user: 'Use R4.' }] } });
  const { trace } = await api.send('doc', p.previewId);
  assert.deepEqual(trace.why, [{ line: 1, reason: 'Optional relationship in the document' }]);
  assert.ok(trace.noRelationship);
  assert.deepEqual(trace.missing, []);
});

test('Review and Why use the actual migrated keys, type and explicit optional rule', async () => {
  const text = 'R1: Pier has a primary key pier_id INTEGER and a required code VARCHAR(12).\n' +
    'R2: Berth has a primary key berth_id INTEGER and a required length_m INTEGER.\n' +
    'R3: A Pier can have many Berths. A Berth may reference zero or one Pier through an optional pier_id foreign key. No assignment history is needed.';
  const reply = [{ why: [{ source: text.split('\n')[1], reason: 'berth_id serves as the parent-side target.' },
    { source: text.split('\n')[0], reason: 'code stores fixed-width text.' }] },
    ...['Pier', 'Berth'].flatMap(n => [{ op: 'addEntity', ref: n, n },
      { op: 'addAttr', e: n, ref: n+'Id', n: n.toLowerCase()+'_id', t: 'INTEGER', pk: true }]),
    { op: 'addAttr', e: 'Pier', ref: 'code', n: 'code', t: 'VARCHAR(12)', nn: true },
    { op: 'addAttr', e: 'Berth', ref: 'length', n: 'length_m', t: 'INTEGER', nn: true },
    { op: 'addRel', p: 'Pier', c: 'Berth', opt: true, card: '1:N' }];
  const { api, preview } = setup(reply);
  const review = await api.send('doc', (await preview({ spec: { ...spec, text } })).previewId);
  assert.ok(review.proposalId, review.error);
  const { model: saved } = await api.claim('doc', { proposalId: review.proposalId, model });
  assert.equal(saved.e[1].a.find(a => a.fk).fk.ref, saved.e[0].a[0].id);
  assert.equal(saved.r[0].opt, true);
  const before = JSON.stringify(saved);
  reply.splice(0, reply.length, { why: [...reply[0].why, { source: '', reason: 'Assumption: nullable FK.' }] });
  const question = 'Why is pier_id nullable on Berth? Explain using R3. Is code fixed width or variable width? Do not change the model.';
  const why = await api.send('doc', (await preview({ model: saved, question, spec: { ...spec, text, thread: [{ user: 'Build' }] } })).previewId);
  assert.ok(!why.proposalId); assert.equal(JSON.stringify(saved), before);
  assert.doesNotMatch(JSON.stringify(why.trace.why), /berth_id|Pier\.pier_id: INTEGER · primary key/);
  for (const { trace } of [review, why]) {
    assert.match(trace.why.find(w => w.line === 3)?.reason ?? '', /Parent key: Pier.pier_id · INTEGER.*Child foreign key: Berth.pier_id · INTEGER · optional/s);
    assert.match(trace.why.find(w => w.line === 1).reason, /Variable length, up to 12 characters/);
    assert.doesNotMatch(JSON.stringify(trace), /fixed-width|parent-side|assumption/i);
    assert.ok(!trace.missing.includes(3));
  }
  reply.splice(0, reply.length, { why: [{ source: '', reason: 'code stores integers.' }],
    gaps: [{ source: '', reason: 'berth_id is the target.' }] }, { op: 'addEntity', ref: 'dock', n: 'Dock' },
    { op: 'addAttr', e: 'dock', ref: 'id', n: 'dock_id', t: 'INTEGER', pk: true });
  const ask = async (question, extra = {}) => api.send('doc', (await preview({ model: saved, question, ...extra, spec: { ...spec, text, thread: [{ user: 'Build' }] } })).previewId);
  for (const [prompt, line] of [
    ['Is code fixed width or variable width? Do not change the model.', 1],
    ['Is code an INTEGER?', 1], ['Is code required?', 1], ['Does a Berth require a Pier?', 3],
    ['Is code required? Make no changes.', 1],
    ['Is code required? Make sure nothing changes.', 1],
    ['Does a Berth require a Pier? Please do not add a Dock.', 3],
    ['Is it possible to leave code unchanged?', 1]
  ]) {
    const result = await ask(prompt);
    assert.ok(!result.proposalId && result.trace?.followUp, result.error || prompt);
    assert.deepEqual(result.trace.why, why.trace.why.filter(w => w.line === line));
    assert.deepEqual(result.trace.gaps, []);
    assert.equal(JSON.stringify(saved), before);
  }
  for (const prompt of ['Does a Berth require a Dock?', 'Is a Dock required for a Berth?']) {
    const result = await ask(prompt);
    assert.ok(!result.proposalId && result.trace?.followUp, result.error || prompt);
    assert.deepEqual(result.trace.why, [{ line: 0, reason: 'There is no Dock in this model.' }]);
    assert.deepEqual(result.trace.gaps, []);
    assert.equal(result.trace.question, undefined);
    assert.equal(JSON.stringify(saved), before);
  }
  const unknown = [{ line: 0, reason: 'I can’t tell from this model.' }];
  for (const prompt of ['Is a relationship required?', 'Is a Relationship required?', 'Does a Berth need a key?',
    'Does a Berth have a parent?', 'Does a Berth require an ID?', 'Does a Pier have Berths?',
    'Does a Berth have a length?', 'Does a Berth need a table?', 'Is a Key required?', 'Is a dock missing?']) {
    assert.deepEqual((await ask(prompt)).trace.why, unknown, prompt);
  }
  const dock = 'Does a Berth require a Dock?';
  const withDock = structuredClone(saved);
  withDock.e.push({ id: 'dock', n: 'Dock', a: [] });
  const partial = structuredClone(saved);
  partial.e.push({ id: 'hidden', n: 'Harbour', a: [] });
  const limited = await ask(dock, { model: partial, excludedIds: new Set(['hidden']) });
  assert.deepEqual(limited.trace?.why, unknown, limited.error || dock);
  assert.deepEqual((await ask(dock, { model: withDock })).trace.why, unknown);
  assert.equal(JSON.stringify(saved), before);
  for (const prompt of ['Can you add a Dock?', 'Is it possible to add a Dock table?',
    'Is the Dock missing? Add a Dock table.', 'Is Dock missing? Make a Dock table.',
    'Does Dock exist? Please create a Dock table.']) {
    const result = await ask(prompt);
    assert.ok(result.proposalId, result.error || prompt);
    assert.equal(JSON.stringify(saved), before);
  }
  reply.splice(0, reply.length, { why: [], question: 'Is berth_id the parent key?' });
  const missing = await ask('Does a Berth need a Marina?');
  assert.equal(missing.trace.question, undefined);
  assert.deepEqual(missing.trace.why, [{ line: 0, reason: 'There is no Marina in this model.' }]);
  reply.splice(0, reply.length, { why: [{ source: '', reason: 'Pier is the parent of Berth.' }] });
  const unmatched = await ask('Is the Dock relationship optional?');
  assert.deepEqual(unmatched.trace.why, [{ line: 0, reason: 'I can’t tell from this model.' }]);
  reply.splice(0, reply.length, { why: [], question: 'Is berth_id the parent key?' });
  const direct = await ask('Does a Berth require a Pier?');
  assert.equal(direct.trace.question, undefined);
  assert.deepEqual(direct.trace.why, why.trace.why.filter(w => w.line === 3));
});

test('Review and Why preserve entity names and cite only matching facts', async () => {
  const text = 'R1: Aisle has a primary key pier_id INTEGER and a required label VARCHAR(8).\n' +
    'R2: Category has a primary key category_id INTEGER.\n' +
    'R3: Each Aisle can have at most one Category. Each Category may reference zero or one Aisle.';
  const reply = [{ why: [{ source: '', reason: 'Assumption: Category can omit the Aisle.' }] },
    ...['Aisle', 'Category'].flatMap(n => [{ op: 'addEntity', ref: n, n },
      { op: 'addAttr', e: n, ref: n+'Id', n: n === 'Aisle' ? 'pier_id' : 'category_id', t: 'INTEGER', pk: true }]),
    { op: 'addAttr', e: 'Aisle', ref: 'label', n: 'label', t: 'VARCHAR(24)', nn: true },
    { op: 'addRel', p: 'Aisle', c: 'Category', opt: true, card: '1:N' }];
  const { api, preview } = setup(reply);
  const review = await api.send('doc', (await preview({ spec: { ...spec, text } })).previewId);
  const { model: saved } = await api.claim('doc', { proposalId: review.proposalId, model });
  reply.splice(1);
  const question = 'Why is pier_id nullable on Category? What type is Aisle label?';
  const follow = () => preview({ model: saved, question, spec: { ...spec, text, thread: [{ user: 'Build' }] } });
  for (const cd of ['zm', 'om']) {
    if (cd === 'om') saved.r[0].cd = cd;
    const before = JSON.stringify(saved);
    const why = await api.send('doc', (await follow()).previewId);
    assert.ok(!why.proposalId); assert.equal(JSON.stringify(saved), before);
    for (const { trace } of cd === 'zm' ? [review, why] : [why]) {
      const count = cd === 'zm' ? 'Each Aisle can have many Category records.' : 'Each Aisle has at least one Category record.';
      assert.ok(trace.why.some(w => w.reason.includes(count) && !w.line), JSON.stringify(trace.why));
      assert.match(JSON.stringify(trace), /lets Category\.pier_id stay empty without a separate assignment table\./);
      assert.doesNotMatch(JSON.stringify(trace), /A Aisle|Categorys|Assumption/i);
      assert.equal(trace.why.find(w => w.reason.includes('Aisle.label: VARCHAR(24)')).line, 0);
    }
  }
  assert.ok(review.trace.why.some(w => w.line === 1 && w.reason.includes('Aisle.pier_id: INTEGER')));
});

for (const [child, rule, cited, separate, id = 'R4'] of [
  ['Policy', 'Each Aisle can have many Policies.\nR5: R4 is withdrawn.', false, true],
  ['Policy', 'Each Aisle can have many Policies.\nR4 has been withdrawn.', false, true],
  ['Policy', 'Each Aisle can have many Policies.\nR5: R4 has been withdrawn.', false, true],
  ['Policy', 'Each Aisle can have many Policies.\nR5: R4 has not been withdrawn.', true, true],
  ['Tray', 'Each Aisle can have many Trays.\n- R83: r72 is withdrawn.', false, true, 'R72'],
  ['Tray', 'Each Aisle can have many Trays.\nR83: R720 is withdrawn.', true, true, 'R72'],
  ['Tray', 'Each Aisle can have many Trays.\nR83: R72 is withdrawn.\nR91: R72 is reaffirmed.', true, true, 'R72'],
  ['Category', 'An Aisle can have many Categories.', true],
  ['Policy', 'Each Aisle may have zero or many Policies.', true],
  ['Policy', 'Each Aisle can have many Policies? No. Each Aisle can have at most one Policy.', false],
  ['Policy', 'Each Aisle can have many Policies per year?', false],
  ['Policy', 'Each Aisle can have many Policies.', true, true],
  ['Policy', 'Each Aisle can have many Policies; is that correct? No. Each Aisle can have at most one Policy.', false, true],
  ['Policy', 'Withdrawn draft; Each Aisle can have many Policies. Current rule: each Aisle can have at most one Policy.', false, true],
  ['Policy', 'Each Aisle can have many Policies. Correction: only one Policy is allowed.', false, true],
  ['Policy', 'Each Aisle can have many Policies — superseded.', false, true],
  ['Policy', 'Old proposal. Each Aisle can have many Policies.', false, true],
  ['Tray', 'An Aisle can have many Trays.', true],
  ['Company', 'An Aisle can have many Subsidiaries.', false],
  ['Company', 'An Office can have many Companies.', false],
  ['Gauge', 'No Aisle can have many Gauges: the limit is one Gauge per Aisle.', false],
]) test(`Review and Why check the count for ${child}: ${rule}`, async () => {
  const text = `R1: Aisle has a primary key aisle_id INTEGER.\nR2: ${child} has a primary key id INTEGER.\n` +
    (separate ? `R3: Each ${child} may reference zero or one Aisle.\n${id}: ${rule}`
      : `R3: ${rule} Each ${child} may reference zero or one Aisle.`);
  const reply = [{ why: [{ source: '', reason: 'Optional foreign key.' }] },
    ...['Aisle', child].flatMap(n => [{ op: 'addEntity', ref: n, n },
      { op: 'addAttr', e: n, ref: n+'Id', n: n === 'Aisle' ? 'aisle_id' : 'id', t: 'INTEGER', pk: true }]),
    { op: 'addRel', p: 'Aisle', c: child, opt: true, card: '1:N' }];
  const { api, preview } = setup(reply);
  const review = await api.send('doc', (await preview({ spec: { ...spec, text } })).previewId);
  const { model: saved } = await api.claim('doc', { proposalId: review.proposalId, model });
  reply.splice(1);
  const beforeWhy = JSON.stringify(saved);
  const question = `Why is aisle_id nullable on ${child}?`;
  const why = await api.send('doc', (await preview({ model: saved, question, spec: { ...spec, text, thread: [{ user: 'Build' }] } })).previewId);
  assert.equal(JSON.stringify(saved), beforeWhy);
  for (const { trace } of [review, why]) {
    const counts = trace.why.filter(w => w.reason.includes(`Each Aisle can have many ${child} records.`));
    assert.deepEqual(counts.map(w => w.line), [cited ? 3 : 0]);
    assert.equal(counts[0].reason.includes('Parent key:'), cited);
    if (separate) {
      const link = trace.why.find(w => w.reason.includes('Parent key:'));
      assert.equal(link.line, 3);
      assert.equal(link.manyLine, cited ? 4 : undefined);
      assert.doesNotMatch(link.reason, /Your decision|still applies/);
    }
  }
});

test('required composite relationship uses both parent columns and distinguishes fixed CHAR', async () => {
  const source = 'R7: Each Run belongs to exactly one Oven.';
  const { api, preview } = setup([{ why: [{ source, reason: 'run_id is the parent target.' }] },
    ...['Oven', 'Run'].flatMap(n => [{ op: 'addEntity', ref: n, n },
      { op: 'addAttr', e: n, ref: n+'Key', n: n+'_id', t: 'INTEGER', pk: true }]),
    { op: 'addAttr', e: 'Oven', ref: 'site', n: 'site', t: 'CHAR(4)', pk: true },
    { op: 'addRel', p: 'Oven', c: 'Run', opt: false, card: '1:N' }]);
  const p = await preview({ spec: { ...spec, text: '# Plant\n'+source } });
  const { trace, groups } = await api.send('doc', p.previewId);
  assert.match(trace.why[0].reason, /Fixed length, 4 characters/);
  assert.match(trace.why[2].reason, /exactly one Oven per Run/);
  assert.equal(trace.why[2].line, 2);
  const rows = groups.flatMap(g => g.rows).filter(row => row.after?.fk);
  assert.deepEqual(rows.map(r => r.summary), ['INTEGER · foreign key to Oven.Oven_id · required', 'CHAR(4) · foreign key to Oven.site · required']);
});

test('no hosted, malformed, empty, binary or oversized specification', async () => {
  const { preview } = setup();
  assert.ok((await preview({ provider: 'openai' })).error);
  for (const text of ['', '  ', 'a\0b', '\ud800', 'é'.repeat(16385)]) assert.ok((await preview({ spec: { ...spec, text } })).error);
});

test('a conflict or why question cannot smuggle operations into review', async () => {
  for (const question of ['Which key?', '']) {
    const { api, preview } = setup([{ why: [{ source: 'A Reef has a code.', reason: 'Reef' }], question }, { op: 'addEntity', ref: 'r', n: 'Reef' }]);
    const p = await preview({ spec: { ...spec, text: spec.text + '\n# Scope' }, question: question ? 'Build it' : 'Why use Reef?' });
    const response = await api.send('doc', p.previewId);
    assert.ok(!response.proposalId); assert.deepEqual(response.trace.missing, [2]);
  }
});
