// run: node --test test/ai-sessions.pretest.js: preview composition, history, busy/cancel; loopback sockets only.
const test = require('node:test'), assert = require('node:assert/strict'), dns = require('node:dns/promises'), https = require('node:https');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { createAudit } = require('../ai-audit.js');
const { createAiAdmission } = require('../ai-admission.js'), { createAiSessions } = require('../ai-sessions.js');
const transport = require('../ai-transport.js'), { createTlsProvider } = require('./ai-fakes/tls-provider');
const { createProvider, answer: fakeAnswer } = require('./ai-fakes/provider'), { createAiCredentials } = require('../ai-credentials.js');
const { PROVIDER_TERMS } = require('../ai-providers.js'), OPTS = require('../options-store.js'), { descMark, syncFks, syncConcepts, syncPhysical } = require('../model.js');

const KEY = 'synthetic"key-fixture', HOST = 'api.openai.com';
const answer = text => JSON.stringify({ choices: [{ message: { content: text } }] });
const table = (id, extra) => ({ id, n: `Table_${id}`, a: [{ id: `${id}_c`, n: `col_${id}`, pk: true }], ...extra });
const M = () => ({ name: 'Shop', r: [], e: [table('t1'), table('t2'), table('h', { sec: { cls: 'restricted' } })] });
const ask = extra => ({ model: M(), provider: 'openai', modelName: 'synthetic-model', mode: 'ask', question: 'First question', ...extra });
const alternate = { provider: 'openrouter', modelName: 'fixture/synthetic-model' };

function rig({ send, appendOk = () => true, writer, confirmSend = async () => true } = {}) {
  const r = { dials: [], rows: [], replies: [] };
  const audit = { append: async row => { r.rows.push(row); return writer ? writer.append(row) : { ok: appendOk(row) }; } };
  const admission = createAiAdmission({ app: '1.0.0', audit, binding: async provider => ({ provider, host: HOST, value: KEY }),
    send: send ?? (async (provider, wire) => { r.dials.push(wire.body); return { status: 200, bodyText: r.replies.shift() ?? answer('First answer') }; }) });
  r.api = createAiSessions({ admission, audit, app: '1.0.0', docPath: () => '/tmp/shop.dl', confirmSend });
  r.turn = async extra => {
    const p = await r.api.preview('doc', ask(extra)), out = await r.api.send('doc', p.previewId);
    if (typeof out.answer === 'string') await r.api.acknowledge('doc', p.previewId);
    return { p, out };
  };
  r.drops = () => r.rows.filter(x => x.event === 'history_dropped').map(x => x.reason);
  return r;
}

test('the preview is the sent body, and the send row carries the counts', async () => {
  const r = rig(), { p, out } = await r.turn();
  assert.deepEqual(r.dials, [p.body]);
  assert.equal(out.answer, 'First answer');
  assert.match(p.body, /Table_t1/); assert.doesNotMatch(p.body, /Table_h|col_h/);
  const { doc, n_sent, n_excluded, n_unclassified, n_overridden, turns, sw } = r.rows[0];
  assert.deepEqual({ doc, n_sent, n_excluded, n_unclassified, n_overridden, turns, sw }, { doc: '/tmp/shop.dl', n_sent: 2, n_excluded: 1,
    n_unclassified: 2, n_overridden: 0, turns: 0, sw: { text: false, imported_text: false, literals_masked: true } });
});

test('a numbered blank build sends only the latest advice turn and preserves the approved bytes', async () => {
  const r = rig(), model = { name: 'Blank', e: [], r: [] };
  const earlier = 'Should I use a ledger or two tables?';
  r.replies.push(answer('The superseded ledger has borrower_phone.'), answer('C1: BOOK\nC2: LOAN'));
  await r.turn({ model, question: earlier });
  await r.turn({ model, question: 'Please refine the two-table option.' });
  const request = { model, namespace: 'logical', mode: 'propose', question: 'Build C1 and C2 only.' };
  r.replies.push(answer('[{"clarify":"What is the key?"}]'));
  const { p, out } = await r.turn(request);
  assert.equal(out.clarify, 'What is the key?');
  assert.equal(r.dials.at(-1), p.body);
  assert.match(p.body, /Please refine the two-table option/);
  assert.match(p.body, /C1: BOOK/);
  assert.match(p.body, /Stop after the closing bracket\. Do not repeat the array or echo the request\./);
  assert.doesNotMatch(p.body, /superseded ledger|borrower_phone/);
  assert.equal(r.rows.findLast(row => row.event === 'send').turns, 1);
  assert.equal((await r.api.acknowledge('doc', p.previewId)).ok, true);
  const follow = await r.api.preview('doc', ask({ ...request, question: 'Keep it simple. Apply C1 and C2 only.' }));
  assert.match(follow.body, /What is the key/);
  assert.doesNotMatch(follow.body, /superseded ledger|borrower_phone/);
  const control = await r.api.preview('doc', ask({ model, question: 'What about the ledger?' }));
  assert.match(control.body, /superseded ledger/);
  assert.doesNotMatch(control.body, /What is the key/);
});

test('DR-13: shipped examples pass default sharing; sensitive typed descriptions stop sharing', async t => {
  const examples = Object.entries(require('../examples.js'));
  const { fromJson } = require('../modeljson.js');
  assert.ok(examples.length > 0);
  for (const [name, make] of examples) {
    const { model } = fromJson(make());
    const r = rig();
    const { p, out } = await r.turn({ model });
    assert.equal(out.answer, 'First answer', name);
    assert.deepEqual(r.dials, [p.body]);
    assert.ok(r.rows[0].n_sent > 0);
    assert.equal(r.rows[0].sw.text, false);
    t.diagnostic(`${name} (${model.name}): default sharing passed, ${r.rows[0].n_sent} tables sent to fake`);

    // Prove the same field is eligible before testing refusal.
    const entity = model.e[0], safe = 'Example table description.';
    Object.assign(entity, { d: safe, dtyp: descMark(safe) });
    const eligible = await rig().api.preview('doc', ask({ model, descriptions: true }));
    assert.ok(eligible.body.includes(safe));

    const d = 'password=syntheticExampleOnly';
    Object.assign(entity, { d, dtyp: descMark(d) });
    const control = rig();
    const { p: refused } = await control.turn({ model, descriptions: true });
    assert.ok(!JSON.stringify(refused).includes('syntheticExampleOnly'));
    assert.deepEqual(refused, { error: `Not sent. Remove credential-like text from the description of ${entity.n} and send it again.` });
    assert.equal(control.dials.length, 0);
    t.diagnostic(`${name}: typed description refused without its value, no preview or send`);
  }
});

test('DR-9 / T-9b: glossary CSV text stays out of both Assistant request bodies', async t => {
  const glossary = require('../glossary.js'), { REGISTER } = require('../ai-payload.js');
  const model = M(), d = 'Locally typed inventory description.';
  Object.assign(model.e[0], { d, dtyp: descMark(d) });
  const plan = glossary.plan(model, 'Term,Abbreviation,Definition,Synonyms,Category\nStockUnit,SKU,CSV_DEF,CSV_SYN,CSV_CAT');
  assert.deepEqual(plan.errors, []);
  glossary.apply(model, plan);
  const [entry] = model.glossary;
  assert.deepEqual([entry.def, entry.syn, entry.cat], ['CSV_DEF', ['CSV_SYN'], 'CSV_CAT']);
  for (const key of ['def', 'syn', 'cat']) assert.equal(REGISTER.Glossary[key].cls, 'I');
  t.diagnostic(`Imported: ${entry.def}, ${entry.syn.join(';')}, ${entry.cat} (class I)`);

  for (const descriptions of [false, true]) {
    const r = rig();
    await r.turn({ model, descriptions });
    assert.equal(r.dials.length, 1);
    const [body] = r.dials;
    assert.doesNotMatch(body, /CSV_DEF|CSV_SYN|CSV_CAT/);
    assert.equal(body.includes(d), descriptions);
    const user = JSON.parse(body).messages.find(m => m.role === 'user').content;
    const data = JSON.parse(user.match(/<untrusted_data>\n([\s\S]+?)\n<\/untrusted_data>/)[1]);
    assert.equal(data.e[0].n, 'Table_t1');
    assert.equal(data.e[0].a[0].n, 'col_t1');
    assert.deepEqual(data.glossary, [{ term: 'StockUnit', abbr: 'SKU' }]);
    t.diagnostic(`descriptions=${descriptions}: ${Buffer.byteLength(body)} offline bytes, Table_t1.col_t1 and StockUnit/SKU present, no private markers`);
  }
});

test('the send row and the confirm dialog count the descriptions that leave', async () => {
  let asked;
  const r = rig({ confirmSend: async request => { asked = request; return true; } }), d = 'Sales orders';
  const model = { name: 'Shop', r: [], e: [table('t1', { d, dtyp: descMark(d) })] };
  await r.turn({ model, descriptions: true });
  assert.equal(r.rows[0].sw.text, true);
  assert.equal(asked.descriptions, 1);
  await r.turn({ model, question: 'Second question' });
  assert.equal(r.rows.filter(x => x.event === 'send')[1].sw.text, false);
  assert.equal(asked.descriptions, 0);
});

test('DR-7: the preview names the unclassified tables, never an excluded one', async () => {
  const model = { name: 'Shop', r: [], e: [table('t1'), table('t2'), table('t3'), table('c', { sec: { cls: 'public' } }), table('h', { sec: { cls: 'restricted' } })] };
  assert.deepEqual((await rig().api.preview('doc', ask({ model }))).unclassified, ['Table_t1', 'Table_t2', 'Table_t3']);
});

test('a key typed into a question is masked in the preview, sent bytes, history and log, with a warning', async () => {
  const secret = `sk-proj-${'Synthetic0'.repeat(4)}`, r = rig();
  const { p, out } = await r.turn({ question: `Why is ${secret} refused?` });
  assert.match(p.body, /Why is \[redacted\] refused\?/);
  assert.match(p.warning, /looked like a key or password/);
  assert.equal(out.answer, 'First answer');
  assert.deepEqual(r.dials, [p.body]);
  const next = await r.api.preview('doc', ask({ question: 'Which table has the password column?' }));
  assert.match(next.body, /Why is \[redacted\] refused\?.*Which table has the password column\?/);
  assert.equal(next.warning, undefined);
  assert.ok(!JSON.stringify([p, out, next, r.dials, r.rows]).includes(secret));
  const both = rig({ appendOk: row => row.event !== 'history_dropped' }); await both.turn();
  assert.match((await both.api.preview('doc', ask({ ...alternate, question: secret }))).warning, /masked\. The AI log could not be updated/);
});

test('overrideIds and policy switches in a request are ignored; excluded names in a question are refused', async () => {
  const r = rig();
  const p = await r.api.preview('doc', ask({ overrideIds: new Set(['h']), excludeLaw: false, switches: { overrideIds: new Set(['h']) } }));
  assert.ok(p.previewId); assert.doesNotMatch(p.body, /Table_h/);
  assert.match((await r.api.preview('doc', ask({ question: 'Explain Table_h' }))).error, /excluded object/);
  assert.ok((await r.api.send('doc', p.previewId)).error, 'a refused preview also retires the previous one');
  for (const bad of [{ question: ' ' }, { provider: '__proto__' }, { modelName: '../x' }, { model: null }]) assert.ok((await r.api.preview('doc', ask(bad))).error);
  assert.deepEqual(r.dials, []);
});

test('6,501 tables: the selection applies before the size limit, exclusions still hold', async () => {
  const model = { name: 'Big', r: [], e: Array.from({ length: 6501 }, (_, i) => table(`b${i}`, i === 7 ? { sec: { cls: 'restricted' } } : {})) };
  const r = rig();
  assert.match((await r.api.preview('doc', ask({ model }))).error, /limit 600000 bytes/);
  const p = await r.api.preview('doc', ask({ model, scope: new Set(['b1', 'b7']) }));
  assert.match(p.body, /Table_b1\b/); assert.doesNotMatch(p.body, /Table_b7\b|Table_b2\b/);
  assert.match((await r.api.preview('doc', ask({ model, scope: new Set(['b1']), question: 'x'.repeat(600_000) }))).error, /limit 600000 bytes/);
});

test('DR-15: narrowing drops history once, before any new send; widening or a new model keeps it', async () => {
  const r = rig();
  await r.turn();
  assert.match((await r.api.preview('doc', ask({ modelName: 'model-next' }))).body, /First question.*First answer/);
  const narrow = { scope: new Set(['t2']), question: 'Second question' };
  for (let i = 0; i < 2; i++) { // the notice survives repeated previews, the audit row does not repeat
    const p = await r.api.preview('doc', ask(narrow));
    assert.equal(p.historyDropped, 'selection_narrowed');
    assert.doesNotMatch(p.body, /First question|First answer/);
    assert.deepEqual(r.drops(), ['selection_narrowed']);
  }
  assert.deepEqual(Object.keys(r.rows.at(-1)).sort(), ['app', 'event', 'reason', 'ts', 'v']);
  await r.turn(narrow);
  const wide = await r.api.preview('doc', ask());
  assert.match(wide.body, /Second question/); assert.equal(wide.historyDropped, undefined);
  assert.equal(r.drops().length, 1);
});

test('DR-15: a new exclusion, another provider and switching off each drop history', async () => {
  for (const [extra, reason] of [[{ excludedIds: new Set(['t1']) }, 'excluded_changed'], [alternate, 'provider_changed']]) {
    const r = rig(); await r.turn();
    const p = await r.api.preview('doc', ask({ question: 'Next', ...extra }));
    assert.equal(p.historyDropped, reason); assert.doesNotMatch(p.body, /First question/);
    assert.deepEqual(r.drops(), [reason]);
  }
  const r = rig({ appendOk: row => row.event !== 'history_dropped' }); await r.turn();
  assert.ok((await r.api.off()).warning, 'a failed log is reported');
  assert.doesNotMatch((await r.api.preview('doc', ask())).body, /First answer/);
  assert.deepEqual(r.drops(), ['switch_off']);
});

test('only an acknowledgment for the matching document, preview and revision commits an answer once', async () => {
  const { api } = rig();
  let revision = 1;
  const state = async () => revision;
  const first = await api.preview('doc', ask());
  assert.equal((await api.send('doc', first.previewId, state)).answer, 'First answer');
  assert.deepEqual(await api.acknowledge('other', first.previewId, state), { ok: false });
  assert.deepEqual(await api.acknowledge('doc', 'wrong-preview', state), { ok: false });
  revision++;
  assert.deepEqual(await api.acknowledge('doc', first.previewId, state), { ok: false });

  const next = await api.preview('doc', ask({ question: 'Second question' }));
  assert.doesNotMatch(next.body, /First question|First answer/);
  await api.send('doc', next.previewId, state);
  assert.deepEqual(await api.acknowledge('doc', next.previewId, state), { ok: true });
  assert.deepEqual(await api.acknowledge('doc', next.previewId, state), { ok: false });
  assert.match((await api.preview('doc', ask())).body, /Second question.*First answer/);
});

test('an acknowledgment cannot revive a turn retired by preview, cancel, close or turn off', async () => {
  for (const stop of ['preview', 'cancel', 'close', 'off']) {
    const { api } = rig(), p = await api.preview('doc', ask());
    await api.send('doc', p.previewId);
    const state = Promise.withResolvers();
    const ack = api.acknowledge('doc', p.previewId, () => state.promise);
    await api[stop]('doc', ask({ question: 'Next question' }));
    state.resolve(undefined);
    assert.deepEqual(await ack, { ok: false }, stop);
    assert.doesNotMatch((await api.preview('doc', ask({ question: 'Next question' }))).body, /First question|First answer/, stop);
  }
});

test('one send at a time; cancel, close and off abort it and a late answer is forgotten', async () => {
  for (const stop of ['cancel', 'close', 'off']) {
    let release, signal; const started = Promise.withResolvers();
    const r = rig({ send: (_p, _w, _b, s) => { signal = s; started.resolve(); return new Promise(done => { release = done; }); } });
    const p = await r.api.preview('doc', ask()), flight = r.api.send('doc', p.previewId);
    await started.promise;
    assert.equal((await r.api.send('doc', p.previewId)).error, 'busy');
    assert.equal((await r.api.preview('doc', ask())).error, 'busy');
    await r.api[stop]('doc');
    assert.ok(signal.aborted);
    release({ status: 200, bodyText: answer('Late answer') });
    assert.deepEqual(await flight, { error: 'Cancelled.' });
    assert.doesNotMatch((await r.api.preview('doc', ask())).body, /Late answer/);
  }
});

test('a key hidden by JSON escapes is masked after parsing, and an unusable reply is logged as an error', async () => {
  const r = rig(), escaped = [...KEY].map(c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`).join('');
  r.replies.push(answer('@').replace('@', () => escaped), '{}');
  assert.equal((await r.turn()).out.answer, '[redacted]');
  assert.ok((await r.turn()).out.error);
  assert.deepEqual([r.rows.at(-1).event, r.rows.at(-1).error], ['error', 'empty']);
});

test('real transport: the TLS socket receives exactly the previewed bytes', async t => {
  const fake = await createTlsProvider('trusted'); t.after(() => fake.close());
  t.mock.method(dns, 'lookup', async () => [{ address: '93.184.216.34', family: 4 }]);
  // Only the destination changes; ai-transport.js still writes to a real verified TLS socket.
  const request = https.request;
  t.mock.method(https, 'request', o => request({ ...o, lookup: undefined, hostname: '127.0.0.1', servername: 'localhost', port: fake.port, ca: fake.ca }));
  const r = rig({ send: transport.send });
  const { p } = await r.turn({ question: 'Größe — 表 \u{1F600} "quoted"' });
  assert.equal(fake.requests.length, 1);
  assert.deepEqual(Buffer.from(fake.requests[0].body), Buffer.from(p.body));
  assert.equal(r.rows[0].bytes_out, fake.requests[0].body.length);
});

test('the real audit writer accepts every row and stores no text or path', { skip: process.platform !== 'linux' }, async t => {
  const userData = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ses-')); t.after(() => fs.rmSync(userData, { recursive: true, force: true }));
  const r = rig({ writer: createAudit({ userData, salt: Buffer.alloc(32) }) });
  assert.equal((await r.turn()).out.warning, undefined);
  const next = await r.api.preview('doc', ask(alternate));
  assert.ok(next.previewId);
  assert.equal(next.warning, undefined);
  const log = fs.readFileSync(path.join(userData, 'ai-audit.jsonl'), 'utf8');
  assert.deepEqual(log.trim().split('\n').map(x => JSON.parse(x).event), ['send', 'answer', 'history_dropped']);
  assert.doesNotMatch(log, /shop|Table_|question|First/i);
});

// Real credentials guard, admission, sessions and transport against a synthetic loopback server.
async function localRig(t, { change = () => {}, appendOk = true, provider = 'local', keyring = () => assert.fail('keyring touched') } = {}) {
  const fake = await createProvider(); t.after(() => fake.close());
  const ts = '2026-12-21T00:00:00.000Z', ack = version => ({ version, ts }), rows = [];
  const l = { fake, rows, server: { host: '127.0.0.1', port: fake.port, listenerPorts: [] },
    options: { 'ai.on': true, 'ai.disclosure': ack(OPTS.disclosureVersion), 'ai.terms': { [provider]: ack(PROVIDER_TERMS[provider].version) } } };
  const localServer = () => l.server;
  const { binding } = createAiCredentials({ read: () => l.options, keyring, getSecret: async () => null, setSecret: keyring, revokeSecret: keyring,
    localServer, now: () => Date.parse(ts) });
  const audit = { append: async row => { rows.push(row); if (row.event === 'send') change(l); return { ok: appendOk }; } };
  const api = createAiSessions({ audit, app: '1.0.0', admission: createAiAdmission({ app: '1.0.0', audit, binding, localServer, send: transport.send }) });
  l.preview = extra => api.preview('doc', ask({ provider, ...extra }));
  l.send = p => api.send('doc', p.previewId);
  return l;
}

test('Local: the loopback server gets exactly the previewed bytes once, without a key or the keyring', async t => {
  // A host or port in the request is ignored: only main's settings choose the server.
  const l = await localRig(t), p = await l.preview({ question: 'Größe — 表 \u{1F600}', host: '127.0.0.2', port: 9, listenerPorts: [] });
  assert.equal(p.localEndpoint, `127.0.0.1:${l.fake.port}`);
  assert.equal((await l.send(p)).answer, 'ok');
  assert.ok((await l.send(p)).error);
  assert.equal(l.fake.connections.length, 1); assert.equal(l.fake.requests.length, 1);
  const [{ body, headers }] = l.fake.requests;
  assert.deepEqual(body, Buffer.from(p.body)); assert.equal(headers.authorization, undefined);
  assert.deepEqual(l.rows.map(x => [x.event, x.provider]), [['send', 'local'], ['answer', 'local']]);
  assert.equal(l.rows[0].route, 'local'); assert.equal(l.rows[0].bytes_out, body.length);
  if (process.platform !== 'linux') return;
  const userData = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'loc-')); t.after(() => fs.rmSync(userData, { recursive: true, force: true }));
  const writer = createAudit({ userData, salt: Buffer.alloc(32) });
  for (const row of l.rows) assert.deepEqual(writer.append(row), { ok: true }, 'the real audit writer accepts the row');
});

test('Local: a schema-capable server gets a constrained edit and returns a reviewable proposal on the first send', async t => {
  const flag = 'ARCHOS_AI_LOCAL_JSON_SCHEMA';
  const saved = process.env[flag];
  t.after(() => { if (saved === undefined) delete process.env[flag]; else process.env[flag] = saved; });
  delete process.env[flag];
  const l = await localRig(t);
  // Fixed schema metadata is not a disclosure of a table called "array".
  const model = { name: 'Shop', target: 'postgres', r: [], e: [{ id: 'hidden', n: 'array', x: 0, y: 0, a: [], sec: { cls: 'restricted' } }] };
  const { syncFks, syncConcepts, syncPhysical } = require('../model.js');
  syncFks(model); syncConcepts(model); syncPhysical(model);
  const edit = { mode: 'propose', namespace: 'logical', question: 'Add a Changelog table with an integer primary key.', model };
  const legacy = await l.preview(edit);
  assert.ok(legacy.previewId, legacy.error);
  assert.equal(JSON.parse(legacy.body).response_format, undefined);
  const hosted = await rig().api.preview('doc', ask(edit));
  process.env[flag] = '1';
  assert.equal((await rig().api.preview('doc', ask(edit))).body, hosted.body);
  assert.equal(JSON.parse((await l.preview()).body).response_format, undefined);

  const supported = { type: 'json_schema', json_schema: { name: 'model_proposal', schema: { type: 'array', items: { type: 'object', additionalProperties: true } } } };
  const ops = [{ op: 'addEntity', ref: 'new_table', n: 'Changelog' }, { op: 'addAttr', e: 'new_table', ref: 'new_key', n: 'id', t: 'integer', pk: true }];
  l.fake.script(({ body }) => {
    const { response_format, stream } = JSON.parse(body);
    return fakeAnswer(!stream && JSON.stringify(response_format) === JSON.stringify(supported)
      ? JSON.stringify(ops) : `Proposed changes: ${JSON.stringify(ops)}`);
  });
  const p = await l.preview(edit);
  assert.ok(p.previewId, p.error);
  assert.equal(l.fake.count, 0);
  const out = await l.send(p);
  assert.equal(l.fake.count, 1);
  assert.deepEqual(l.fake.requests[0].body, Buffer.from(p.body));
  assert.ok(out.proposalId, out.error);
  assert.match(JSON.stringify(out.groups), /Changelog/);
});

test('Local: assistant off, old consent, a changed server or a failed audit write give zero connections', async t => {
  const old = { version: 1, ts: '2026-12-21T00:00:00.000Z' };
  const changes = {
    off: l => { l.options = { ...l.options, 'ai.on': false }; },
    'old terms': l => { l.options = { ...l.options, 'ai.terms': { local: old } }; },
    'no terms': l => { l.options = { ...l.options, 'ai.terms': {} }; },
    'other disclosure': l => { l.options = { ...l.options, 'ai.disclosure': { ...old, version: OPTS.disclosureVersion + 1 } }; },
    'no server': l => { l.server = null; },
  };
  for (const [name, change] of Object.entries(changes)) {
    const before = await localRig(t), p = await before.preview();
    change(before);
    assert.ok((await before.send(p)).error, name);
    assert.deepEqual([before.fake.connections.length, before.rows.length], [0, 0], name);
  }
  changes['other port'] = l => { l.server = { ...l.server, port: l.server.port === 65535 ? 65534 : l.server.port + 1 }; };
  for (const [name, change] of Object.entries(changes)) {
    const during = await localRig(t, { change });
    assert.ok((await during.send(await during.preview())).error, name);
    assert.equal(during.fake.connections.length, 0, name);
    assert.deepEqual(during.rows.map(x => x.event), ['send', 'cancelled'], name);
  }
  const failed = await localRig(t, { appendOk: false });
  assert.match((await failed.send(await failed.preview())).error, /log cannot be written/);
  assert.equal(failed.fake.connections.length, 0);
});

test('a hosted provider without a key is still refused, even with a local server set', async t => {
  const lookup = t.mock.method(dns, 'lookup', () => assert.fail('DNS reached'));
  const l = await localRig(t, { provider: 'openai', keyring: async () => true });
  assert.ok((await l.send(await l.preview())).error);
  assert.deepEqual([lookup.mock.callCount(), l.fake.connections.length, l.rows.length], [0, 0, 0]);
});

test('a hosted send without the main confirmation reaches no provider; Local is not asked', async () => {
  // undefined: nothing wired in main. false: Cancel. The others: no click to rely on.
  for (const confirmSend of [undefined, async () => false, async () => 'yes', async () => { throw new Error('no window'); }]) {
    const r = rig(), admission = { invalidate() {}, preview: () => ({ previewId: 'p1' }), send: async () => r.dials.push('sent') };
    const api = createAiSessions({ admission, audit: {}, app: '1.0.0', ...(confirmSend && { confirmSend }) });
    await api.preview('doc', ask());
    assert.deepEqual(await api.send('doc', 'p1'), { error: 'Not sent. Nothing left this computer.' });
    assert.ok((await api.send('doc', 'p1')).error, 'the preview is spent');
    assert.deepEqual(r.dials, []);
    await api.preview('doc', ask({ provider: 'local' }));
    await api.send('doc', 'p1');
    assert.deepEqual(r.dials, ['sent']);
  }
});

test('one dialog at a time, and a cancel while it is open wins over a later Send click', async () => {
  let click, asked = 0;
  const r = rig({ confirmSend: () => { asked++; return new Promise(done => { click = done; }); } });
  const p = await r.api.preview('doc', ask()), flight = r.api.send('doc', p.previewId);
  const other = await r.api.preview('other', ask());
  assert.ok((await r.api.send('other', other.previewId)).error);
  r.api.cancel('doc'); click(true);
  assert.deepEqual(await flight, { error: 'Cancelled.' });
  assert.equal(asked, 1); assert.deepEqual(r.dials, []);
});

function editableModel() {
  const model = M();
  for (const entity of model.e) { Object.assign(entity, { x: 0, y: 0 }); entity.a[0].t = 'INT'; }
  syncFks(model); syncConcepts(model); syncPhysical(model);
  return model;
}

for (const destination of [{ provider: 'openai', modelName: 'gpt-4.1-mini' }, alternate]) {
  test(`${destination.provider}: an independent recommendation survives a protected description`, async () => {
    const add = { op: 'addAttr', e: 'E1', ref: 'recorded', n: 'recorded_on', t: 'DATE', nn: false };
    const describe = { op: 'setAttrDesc', a: 'E1.1', d: 'Proposed column wording' };
    const missing = 'Index on Table_t2: use the index editor.\nWhether Table_t2 needs a required field is undecided.';
    for (const [text, share] of [[undefined, false], ['', false], ['Original fixture wording', true], ['Original fixture wording', false]]) {
      const note = { omitted: text !== undefined && !share ? 'C2: omitted.' : `${missing}\nSuggested text: ${describe.d}` };
      for (const edits of [[add], [describe], [note, add, describe], [describe, add]]) {
        const model = editableModel(), column = model.e[0].a[0], r = rig();
        if (text !== undefined) Object.assign(column, { d: text, dtyp: descMark(text) });
        const reply = destination.provider === 'openai' ? { operations: edits } : edits;
        const held = text !== undefined && !share && edits.includes(describe);
        r.replies.push(answer('C1: Add a nullable recorded_on DATE to Table_t1.\nC2: Describe Table_t1.col_t1.'), answer(JSON.stringify(reply)));
        await r.turn({ ...destination, model, descriptions: share, composer: true });
        const question = 'Apply your recommendations to the model.';
        const { p, out } = await r.turn({ ...destination, model, descriptions: share, composer: true, mode: 'propose', namespace: 'logical', question });
        assert.deepEqual(r.dials, [r.dials[0], p.body], 'one ordinary request per Send, no resend');
        assert.equal(p.direct, !share);
        assert.equal(p.body.includes('Original fixture wording'), share);
        assert.match(p.body, /C1: Add a nullable recorded_on DATE/);
        if (held) {
          assert.match(out.omitted ?? out.error, /description.+not sent/i);
          assert.doesNotMatch(JSON.stringify(out), /Original fixture wording|Proposed column wording/);
        }
        assert.equal(!!out.proposalId, !held || edits.includes(add), JSON.stringify(out));
        if (!out.proposalId) continue;
        assert.equal(out.counts.Additions, Number(edits.includes(add)));
        assert.equal(out.counts.Descriptions, Number(!held && edits.includes(describe)));
        if (edits.includes(note)) assert.equal(out.assistantNote, note.omitted);
        const accepted = await r.api.claim('doc', { proposalId: out.proposalId, model });
        assert.equal(accepted.model.e[0].a[0].d, !held && edits.includes(describe) ? describe.d : text);
      }
    }
  });
}

test('protected descriptions do not make coupled, invalid or unselected edits reviewable', async () => {
  const model = editableModel();
  model.e[0].d = 'Private catalog wording';
  const desc = { op: 'setEntityDesc', e: 'E1', d: 'New wording' };
  const rename = { op: 'renameEntity', e: 'E2', n: 'Other' };
  const advice = 'C1: Describe Table_t1: "New wording".\nC2: Rename Table_t2 to Other.';
  for (const [ops, question, why, prior = advice] of [
    [[desc, { ...rename, e: 'E1' }], 'Apply your suggestions.', /not be separated safely/],
    [[desc, { op: 'addRel', p: 'E1', c: 'E2' }], 'Apply your suggestions.', /not be separated safely/],
    [[desc, rename], 'Only if all changes are possible, apply them.', /not be separated safely/],
    [[desc, rename], 'Apply your suggestions.', /not be separated safely/, `${advice}\nBoth or neither.`],
    [[{ ...desc, d: 'GO' }, rename], 'Apply your suggestions.', /was refused/],
    [[desc, { ...rename, item: 'C2' }], 'Apply C1 only.', /more than you selected/],
  ]) {
    const r = rig(); r.replies.push(answer(prior), answer(JSON.stringify(ops)));
    await r.turn({ model });
    const { out } = await r.turn({ model, mode: 'propose', namespace: 'logical', question });
    assert.match(out.omitted ?? out.error, why);
    assert.equal(out.proposalId, undefined);
    assert.doesNotMatch(JSON.stringify(out), /Private catalog wording|New wording/);
  }
});

test('a partial Review needs standalone recommendations, not merely distinct targets', async () => {
  const model = editableModel(), column = model.e[0].a[0];
  model.e[0].n = 'Glaze';
  model.e[0].d = 'Includes pending and received intakes.';
  Object.assign(column, { n: 'Hue', d: 'Kiln tile reference' });
  model.e[0].a.push({ id: 'mix', n: 'Mix', t: 'INT', nn: false });
  syncConcepts(model); syncPhysical(model);
  const before = structuredClone(model);
  const describe = { op: 'setAttrDesc', a: 'E1.1', d: 'Pigment' };
  const rename = { op: 'renameAttr', a: 'E1.2', n: 'Blend' };
  const headings = 'C3: Glaze.Hue description: "Pigment"\nC4: Rename Glaze.Mix to Blend';
  const request = 'Please apply your recommendations.';
  const intro = 'Here are my recommendations:';
  const condition = 'C4 depends on C3. Do not rename Mix without changing Hue’s description.';
  const omitted = { omitted: 'C3 cannot be applied because the current description was not provided.' };
  for (const [advice, ops, question, review] of [
    [`${headings}.`, [rename, describe], request, true],
    [`${headings}.\n${condition}`, [rename, describe], request, false],
    [`${headings}.\n${condition}`, [omitted, rename], request, false],
    [`${headings}.`, [omitted, rename], 'Only if all changes are possible, apply them.', false],
    [`${headings}.\nLeave Mix as it stands until Hue has its new definition.`, [omitted, rename], 'Apply C3 and C4.', false],
    [`${headings}.\n${condition}`, [rename], request, false],
    [`${intro}\n${headings}.`, [rename, describe], request, true],
    [`${intro}\n${headings}.`, [omitted, rename], request, true],
    [`${headings}.`, [{ ...describe, omitted: condition }, rename], 'Apply C3 and C4.', false],
    [`${intro} Apply C4 only together with C3.\n${headings}.`, [omitted, rename], request, false],
    [`${headings} once Hue carries the revised meaning.`, [describe, rename], 'Please apply your recommendations.', false],
    [`${headings}.`, [describe, rename], 'Apply C3 and C4 as a single change.', false],
    ['Change the definition of Glaze to exclude pending rows. Make Glaze.Mix required only after updating that definition.',
      [{ op: 'setEntityDesc', e: 'E1', d: 'Includes received intakes only.' }, { op: 'setAttrNull', a: 'E1.2', nn: true }], 'Apply your suggestions.', false],
  ]) {
    const r = rig(); r.replies.push(answer(advice), answer(JSON.stringify(ops)));
    await r.turn({ model, composer: true });
    const { out } = await r.turn({ model, composer: true, question, mode: 'propose', namespace: 'logical' });
    assert.equal(!!out.proposalId, review, `${advice}\n${question}\n${JSON.stringify(out)}`);
    assert.match(out.omitted, review ? /not sent/ : /not be separated safely/, `${question}\n${JSON.stringify(out)}`);
    if (review) {
      const accepted = await r.api.claim('doc', { proposalId: out.proposalId, model });
      assert.deepEqual(accepted.model.e[0].a[0], before.e[0].a[0]);
      assert.equal(accepted.model.e[0].a[1].n, 'Blend');
    }
    assert.deepEqual(model, before);
  }
});

test('apply-time prerequisites invalidate otherwise standalone recommendations', async () => {
  const model = editableModel();
  model.e[0].d = 'Original fixture wording';
  const desc = { op: 'setEntityDesc', e: 'E1', d: 'New wording' };
  const add = { op: 'addAttr', e: 'E2', ref: 'snapshot', n: 'snapshot_on', t: 'DATE', nn: false };
  const advice = 'C1: Describe Table_t1: "New wording".\nC2: Add a nullable snapshot_on DATE to Table_t2.';
  const question = 'Apply your suggestions.';
  for (const [note, review] of [
    [undefined, true],
    ['C1 was not applied.', true],
    ['C1 was not applied. Do not add Table_t2.snapshot_on until C1 is applied; C2 depends on C1.', false],
    ['C1 was not applied. Leave the rest alone until the definition is changed.', false],
    ['C1 was not applied.\nSuggested text: New wording', false],
    ['C2 was not applied.', false],
  ]) for (const operations of [[desc, add], [add]]) {
    const r = rig();
    r.replies.push(answer(advice), answer(JSON.stringify(note ? [{ omitted: note }, ...operations] : operations)));
    await r.turn({ model, composer: true });
    const { p, out } = await r.turn({ model, question, composer: true, mode: 'propose', namespace: 'logical' });
    assert.equal(p.body.includes(model.e[0].d), false);
    assert.equal(!!out.proposalId, review, note);
    if (!review) {
      assert.match(out.omitted, /not be separated safely/);
      if (operations.includes(desc)) assert.doesNotMatch(JSON.stringify(out), /New wording/);
    } else {
      const accepted = await r.api.claim('doc', { model, proposalId: out.proposalId });
      assert.equal(accepted.model.e[0].d, model.e[0].d);
      assert.equal(accepted.model.e[1].a.at(-1).n, 'snapshot_on');
    }
  }
});

test('a whole-plan request reviews only the displayed change and rejects stale context', async () => {
  const r = rig(), model = editableModel(), config = { ...alternate, model, namespace: 'logical', composer: true };
  const add = { op: 'addAttr', e: 'E2', ref: 'recorded', n: 'recorded_on', t: 'DATE', nn: false };
  r.replies.push(answer(JSON.stringify({ recommendations: [{ operations: [add], requires: [] }] })), answer('[{"apply":["C1"]}]'));
  const advice = await r.turn({ ...config, question: 'What edits do you recommend?' });
  assert.match(advice.out.answer, /C1: Add nullable recorded_on DATE to Table_t2/);
  const request = { ...config, mode: 'propose', question: 'Could yo uplease revise the model using your suggestions?' };
  const { out } = await r.turn(request);
  assert.ok(out.proposalId, JSON.stringify(out));
  const accepted = await r.api.claim('doc', { proposalId: out.proposalId, model });
  assert.equal(accepted.model.e[1].a.at(-1).n, add.n);
  assert.match((await r.api.preview('doc', { ...request, model: accepted.model })).error, /no longer/);
  assert.equal(r.dials.length, 2);
});

test('only complete advice plans are rendered; prefaced and malformed plans stay unreadable', async () => {
  const add = { op: 'addAttr', e: 'E2', ref: 'recorded', n: 'recorded_on', t: 'DATE', nn: false };
  const plan = JSON.stringify({ recommendations: [{ operations: [add], requires: [] }] });
  const fenced = '```json\n' + plan + '\n```';
  const prose = 'C1: Add a nullable date to Table_t2.';
  const unreadable = 'Improvement suggestions are unavailable. DataLabs could not read this reply.';
  for (const [reply, expected] of [
    [prose, prose],
    [fenced, 'C1: Add nullable recorded_on DATE to Table_t2'],
    [`Here is the plan: ${plan}`, unreadable],
    [`Here is the plan:\n${fenced}`, unreadable],
    [`Here is the plan: ${JSON.stringify([add])}`, unreadable],
    ['Here is the plan: [{"e":"E1","\\u006fp":"renameEntity","n":"Sales"}]', unreadable],
    ['Here is the plan:\n{"recommendations": [', unreadable],
  ]) {
    const r = rig(), model = editableModel(), before = structuredClone(model);
    r.replies.push(answer(reply));
    const { p, out } = await r.turn({ ...alternate, model, namespace: 'logical', composer: true, question: 'What edits do you recommend?' });
    assert.equal(out.answer, expected);
    if (expected === unreadable) assert.match(out.advice, /Your model has not changed\..*open Review My Model/);
    if (reply === fenced) assert.match(out.advice, /apply C1/);
    assert.equal(out.proposalId, undefined);
    assert.deepEqual(model, before);
    assert.deepEqual(r.dials, [p.body], 'only the approved request was sent');
  }
});

test('Sales advice keeps valid items alongside malformed and unsupported items without applying anything', async t => {
  const r = rig(), model = editableModel();
  model.e[0].n = 'Sales Order';
  const before = structuredClone(model);
  const config = { model, modelName: 'gpt-4.1-mini', namespace: 'logical', composer: true };
  const add = { op: 'addAttr', e: 'E1', ref: 'date', n: 'order_date', t: 'DATE', nn: false };
  const good = { requires: [], operations: [add] };
  const unsupported = { requires: [], operations: [{ op: 'PRIVATE_UNSUPPORTED_FIXTURE', e: 'E1' }] };
  for (const [question, broken, reason] of [
    ['How can we improve this model', { operations: [add] }, /missing change details/],
    ['How can we improve it', unsupported, /not supported/],
  ]) await t.test(question, async () => {
    r.replies.push(answer(JSON.stringify({ recommendations: [broken, good] })));
    const { p, out } = await r.turn({ ...config, question });
    assert.match(out.answer, /C2: Add nullable order_date DATE to Sales Order/);
    assert.match(out.answer, reason);
    assert.doesNotMatch(out.answer, /PRIVATE_UNSUPPORTED_FIXTURE|"operations"/);
    assert.match(out.advice, /apply C2/);
    assert.equal(out.proposalId, undefined);
    assert.deepEqual(model, before);
    assert.equal(r.dials.at(-1), p.body);
  });
  const apply = async label => {
    r.replies.push(answer(JSON.stringify({ operations: [{ apply: [label] }] })));
    return (await r.turn({ ...config, mode: 'propose', question: `Apply ${label} only.` })).out;
  };
  const refused = await apply('C1');
  assert.equal(refused.proposalId, undefined);
  assert.match(refused.omitted, /C1:.*not supported/);
  const review = await apply('C2');
  assert.equal(review.counts.Additions, 1);
  assert.deepEqual(model, before);
  const { model: accepted } = await r.api.claim('doc', { proposalId: review.proposalId, model });
  assert.deepEqual(accepted.e[0].a.map(({ n, t, nn }) => [n, t, nn]),
    [...before.e[0].a.map(({ n, t, nn }) => [n, t, nn]), ['order_date', 'DATE', false]]);
  assert.equal(r.dials.length, 4);
  r.replies.push(answer(JSON.stringify({ recommendations: [{ ...good, requires: [1] }, { ...good, requires: [1] }] })));
  const { out: held } = await r.turn({ ...config, question: 'What would you change?' });
  assert.match(held.answer, /^No suggested change can be applied\.\nC1: Not included.*valid prerequisites.*\nC2: Not included.*Requires C1/);
  assert.match(held.advice, /open Review My Model/);
  assert.equal(held.proposalId, undefined);
});

test('ordinary OpenAI Sales Apply meets the JSON-object contract before Review', async t => {
  const model = editableModel();
  model.name = 'Sales';
  model.e = [{ id: 'sales', n: 'Sales', x: 0, y: 0, a: [{ id: 'sid', n: 'sale_id', t: 'INT', pk: true }] }];
  syncFks(model); syncConcepts(model); syncPhysical(model);
  const before = structuredClone(model);
  const fields = [['sale_date', 'DATE'], ['customer_id', 'INT'], ['total_amount', 'DECIMAL(12,2)']];
  const operations = fields.map(([n, type]) => ({ op: 'addAttr', e: 'E1', ref: n, n, t: type, nn: false }));
  const replies = [{ recommendations: [{ requires: [], operations }] },
    { operations: [{ apply: ['C1'] }] }, { operations: [{ op: 'addAttr', e: 'E1', n: 'unreviewed' }] }];
  const bodies = [];
  const r = rig({ send: async (_provider, wire) => {
    bodies.push(wire.body);
    const { messages, response_format } = JSON.parse(wire.body);
    if (process.env.AI_TRACE_SALES === '1' && bodies.length <= 2) t.diagnostic(wire.body);
    if (response_format?.type === 'json_object' && !messages.some(({ content }) => /json/i.test(content))) {
      return { status: 400, bodyText: JSON.stringify({ error: { message: 'messages must contain the word json to use json_object' } }) };
    }
    return { status: 200, bodyText: answer(JSON.stringify(replies[bodies.length - 1])) };
  } });
  const config = { model, modelName: 'gpt-4.1-mini', namespace: 'logical', composer: true };
  const advice = await r.turn({ ...config, question: 'How can we improve this model?' });
  assert.equal(advice.p.objects, 1);
  assert.equal(advice.p.direct, true);
  assert.match(advice.out.answer, /C1:/);
  for (const [name] of fields) assert.ok(advice.out.answer.includes(name), advice.out.answer);
  assert.equal(advice.out.proposalId, undefined);
  assert.deepEqual(model, before);

  const { p, out } = await r.turn({ ...config, mode: 'propose', question: 'Update the model as per your recommendations.' });
  assert.equal(p.direct, true);
  assert.deepEqual(bodies, [advice.p.body, p.body]);
  const { messages, response_format } = JSON.parse(p.body);
  assert.deepEqual(response_format, { type: 'json_object' });
  assert.match(messages.at(-1).content, /Update the model as per your recommendations\.$/);
  assert.ok(out.proposalId, out.error ?? out.omitted);
  assert.equal(out.counts.Additions, 3);
  assert.deepEqual(model, before, 'Review does not mutate Sales');
  const { model: accepted } = await r.api.claim('doc', { proposalId: out.proposalId, model });
  const additions = accepted.e[0].a.slice(1);
  assert.deepEqual(additions.map(({ n, t, nn }) => [n, t, nn]), fields.map(([n, type]) => [n, type, false]));
  before.e[0].a.push(...additions);
  assert.deepEqual(accepted, before);

  const invalid = await r.turn({ ...config, mode: 'propose', question: 'Update the model as per your recommendations.' });
  assert.equal(invalid.out.proposalId, undefined);
  assert.ok(invalid.out.error ?? invalid.out.omitted);
  assert.deepEqual(bodies, [advice.p.body, p.body, invalid.p.body]);
  assert.deepEqual(model.e[0].a.map(a => a.n), ['sale_id']);
});

test('ordinary advice retains independent C5 while withholding C4 and its prerequisite', async () => {
  const model = editableModel(), original = 'Original definition';
  model.e[0].d = original;
  const before = structuredClone(model);
  const description = { op: 'setEntityDesc', e: 'E1', d: 'Proposed definition' };
  const rename = { op: 'renameEntity', e: 'E1', n: 'Receipts' };
  const add = { op: 'addAttr', e: 'E2', ref: 'recorded', n: 'recorded_on', t: 'DATE', nn: false };
  const r = rig(), config = { model, modelName: 'gpt-4.1-mini', namespace: 'logical', composer: true };
  r.replies.push(answer(JSON.stringify({ recommendations: [
    { requires: null, operations: [add] }, { requires: null, operations: [add] },
    { requires: [], operations: [description] }, { requires: [3], operations: [rename] }, { requires: [], operations: [add] },
  ] })));
  const advice = await r.turn({ ...config, question: 'What improvements do you recommend?' });
  assert.match(advice.out.answer, /C4: Not included\. Requires C3.*\nC5: Add nullable recorded_on DATE to Table_t2/);
  assert.doesNotMatch(advice.out.answer, /Original definition|Proposed definition/);
  const apply = async n => {
    r.replies.push(answer(JSON.stringify({ operations: [{ apply: [`C${n}`] }] })));
    return r.turn({ ...config, mode: 'propose', question: `Apply C${n} only.` });
  };
  const held = await apply(4);
  assert.match(held.out.omitted, /C4: Requires C3/);
  assert.equal(held.out.proposalId, undefined);
  const { p, out } = await apply(5);
  assert.equal(out.counts.Additions, 1);
  assert.equal(r.dials.length, 3);
  assert.equal(r.dials.at(-1), p.body);
  const accepted = await r.api.claim('doc', { proposalId: out.proposalId, model });
  assert.equal(accepted.model.e[0].d, original);
  assert.equal(accepted.model.e[0].n, before.e[0].n);
  const { n, t, nn } = accepted.model.e[1].a.at(-1);
  assert.deepEqual([n, t, nn], ['recorded_on', 'DATE', false]);
  assert.deepEqual(model, before);
});

test('a description on a new link is refused with a reason', async () => {
  const { api } = rig({ send: async () => ({ status: 200, bodyText: answer('[{"op":"addRel","p":"E1","c":"E1","d":"Each order line"}]') }) });
  const shown = await api.preview('doc', ask({ mode: 'propose', namespace: 'logical' }));
  assert.equal((await api.send('doc', shown.previewId)).error,
    'The assistant tried to put a description on a link, which is not allowed. Your model has not changed. Ask again.');
});

test('a removed key: Send says the key is missing, before asking to send', async () => {
  let saved = KEY, asked = 0;
  const read = () => ({ 'ai.on': true, 'ai.disclosure': { version: OPTS.disclosureVersion },
    'ai.terms': { openai: { version: PROVIDER_TERMS.openai.version } } });
  const credentials = createAiCredentials({ read, keyring: async () => true, getSecret: async () => saved, now: () => Date.parse(PROVIDER_TERMS.openai.checked) });
  const audit = { append: async () => ({ ok: true }) };
  const api = createAiSessions({ admission: createAiAdmission({ app: '1.0.0', audit, binding: credentials.binding, send: async () => assert.fail('sent') }),
    audit, app: '1.0.0', noKey: credentials.noKey, confirmSend: async () => { asked++; return true; } });
  const p = await api.preview('doc', ask());
  saved = null;
  assert.match((await api.send('doc', p.previewId)).error, /No API key is saved for this provider/);
  assert.equal(asked, 0);
});

test('only a plain first Local question can skip review without prior approval', async () => {
  const audit = { append: async () => ({ ok: true }) };
  const admission = createAiAdmission({ audit, localServer: () => ({ host: '127.0.0.1', port: 8080 }) });
  const api = createAiSessions({ admission, audit });
  const model = { target: 'postgres', e: [], r: [] };
  const preview = extra => api.preview('doc', ask({ provider: 'local', model, ...extra }));
  assert.equal((await preview()).firstLocal, true);
  for (const extra of [{ provider: 'openai' }, { personality: 'Answer briefly' }, { descriptions: true },
    { mode: 'propose', namespace: 'logical' }, { question: 'password=syntheticExampleOnly' },
    { model: { ...model, name: 'Private' } }, { model: { ...model, target: 'mysql' } },
    { model: { ...model, e: [table('h', { sec: { cls: 'restricted' } })] } }]) {
    const p = await preview(extra);
    assert.ok(p.previewId, p.error);
    assert.equal(p.firstLocal || p.approved, false);
  }
});

test('Local: asking for a proposal on already shared project structure needs no second check', async t => {
  const l = await localRig(t), names = ['Customer', 'Address', 'Sales Order', 'Order Line', 'Ledger'];
  const model = M();
  model.e = [...names.map((n, i) => table(`t${i}`, { n })), model.e[2]];
  const edit = { model, mode: 'propose', namespace: 'logical', question: 'Apply this recommendation please' };
  assert.equal((await l.preview(edit)).approved, false);
  const first = await l.preview({ model });
  assert.equal(first.approved || first.firstLocal, false);
  assert.deepEqual(first.unclassified, names);
  assert.equal((await l.send(first)).answer, 'ok');
  const next = await l.preview(edit);
  assert.equal(next.approved, true);
  assert.doesNotMatch(next.body, /Table_h|col_h/);
  for (const extra of [{ descriptions: true }, { modelName: 'other' }, { question: 'password=syntheticExampleOnly' },
    { model: { ...model, e: [...model.e, table('new')] } }]) {
    assert.equal((await l.preview({ ...edit, ...extra })).approved, false);
  }
  assert.equal(l.fake.count, 1);
});

test('one-step send is approved only for the destination and objects last sent', async () => {
  const r = rig(), local = extra => ({ ...extra });
  const approved = async extra => (await r.api.preview('doc', ask(local(extra)))).approved;
  const add = (...ids) => ({ ...M(), e: [...M().e, ...ids.map(id => table(id))] });
  assert.equal(await approved(), false); // first send of a document
  assert.equal(await approved(), false); // a preview alone approves nothing
  await r.turn(local());
  assert.equal(await approved(), true);
  for (const field of [m => m.e[0], m => m.e[0].a[0]]) {
    const model = M();
    field(model).n = 'Renamed';
    assert.equal(await approved({ model }), false);
    const typed = d => Object.assign(field(model), { d, dtyp: descMark(d) });
    typed('First description');
    await r.turn({ model, descriptions: true });
    assert.equal(await approved({ model, descriptions: true }), true);
    typed('Revised description');
    assert.equal(await approved({ model, descriptions: true }), false);
    await r.turn(local());
  }
  assert.equal(await approved({ model: add('t3') }), false); // new content
  assert.equal(await approved({ modelName: 'other-model' }), false);
  const changedProvider = await r.api.preview('doc', ask({ provider: 'openrouter' }));
  assert.ok(changedProvider.previewId);
  assert.equal(changedProvider.approved, false);
  await r.turn(local());
  assert.equal(await approved({ descriptions: true }), false);
  assert.equal(await approved({ mode: 'propose', namespace: 'logical' }), false); // first change request
  assert.equal(await approved({ question: 'password=syntheticExampleOnly' }), false); // a warning is shown first
  await r.api.off();
  assert.equal(await approved(), false);
});
