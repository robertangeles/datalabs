'use strict';
// Compare merge and paste must not let a column that names no source reach AI Assistant (chat payload, MCP) from an independent physical model.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { build } = require('../ai-payload.js');
const { createMcpTools } = require('../mcp-tools.js');
const { materialize } = require('../ddl.js');
const { mountOwned, rootOf, aiView, addRel, syncFks, copyEntities, pasteEntities, activatePhysical, validate, detachRel, delEntity } = require('../model.js');
const { applyToModel, mergeIntoFile } = require('../compare.js');

const table = (id, n, ...extra) => ({ id, n, x: 0, y: 0, a: [{ id: `${id}k`, n: `${n}Id`, t: 'INT', pk: true }, ...extra] });
const independent = () => {
  const M = { name: 'Clinic', target: 'postgres', seq: { e: 0, r: 0 }, r: [], e: [table('h', 'HealthRecord'), table('o', 'Room'), table('w', 'Ward')] };
  materialize(M);
  const Y = mountOwned(M);
  return { M, Y, named: n => Y.e.find(e => e.n === n) };
};
// Everything AI Assistant can read: the chat payload, and MCP's list plus each listed entity.
const sent = async Y => {
  const view = aiView(Y), tools = createMcpTools({ readModel: () => view, audit: () => true }), signal = new AbortController().signal;
  const call = async (name, args) => (await tools.call({ name, arguments: args }, signal)).result.content[0].text;
  const list = await call('list_entities', {});
  const all = [];
  for (const m of list.matchAll(/\bE\d+\b/g)) all.push(await call('get_entity_structure', { entity: m[0] }));
  return build(view, null, {}).payload + list + all.join('');
};
const column = { name: 'hiv_status', type: 'integer', nullable: true };
const created = { phase: 70, op: 'createTable', table: { name: 'hiv_register', columns: [column], pk: [], fks: [], uniques: [], indexes: [] } };
const merges = { createTable: created, addColumn: { phase: 75, op: 'addColumn', table: 'Room', col: column } };
const items = op => [{ id: op.op, ops: [op] }];
const restrict = M => { M.e.push({ ...table('s', 'hiv_register', { id: 'sx', n: 'hiv_status', t: 'INT' }), sec: { cls: 'restricted' } }); };

test('a Compare merge into an independent model does not send what it added while a table is marked', async () => {
  for (const [name, op] of Object.entries(merges)) {
    const { M, Y } = independent();
    restrict(M);
    applyToModel(Y, items(op), 'postgres');
    const text = await sent(Y);
    assert.doesNotMatch(text, /hiv_/, name);
    assert.match(text, /Ward/, name);
  }
});

test('a Compare merge into another independent model of a file does not send what it added', async () => {
  for (const [name, op] of Object.entries(merges)) {
    const { M } = independent();
    restrict(M);
    const r = mergeIntoFile(M, M.pm, items(op), 'postgres', { validate, sync: () => {}, activatePhysical, mount: mountOwned, rootOf });
    assert.equal(r.error, undefined, name);
    assert.doesNotMatch(await sent(mountOwned(r.model)), /hiv_/, name);
  }
});

test('with nothing classified a Compare merge changes nothing that is sent', async () => {
  const { M, Y } = independent();
  applyToModel(Y, items(created), 'postgres');
  const text = await sent(Y);
  M.physical[0].aiOrigins = true;
  assert.equal(text, await sent(Y));
  assert.match(text, /hiv_status/);
});

test('a table pasted from an older independent model stays held back in a new one', async () => {
  const old = independent(), { M, Y } = independent();
  delete old.M.physical[0].aiOrigins;
  old.named('Room').a.push({ id: 'c1', n: 'DiagnosisCode', t: 'INT', sourceId: null });
  M.e[0].sec = { cls: 'restricted' };
  pasteEntities(Y, copyEntities(old.Y, [old.named('Room').id]));
  assert.doesNotMatch(await sent(Y), /DiagnosisCode/);
});

test('a child pasted without the parent it was related to does not send the marked key name', async () => {
  const { M, Y, named } = independent();
  assert.ok(addRel(Y, named('HealthRecord').id, named('Room').id)); syncFks(Y);
  M.e[0].sec = { cls: 'restricted' };
  const [id] = pasteEntities(Y, copyEntities(Y, [named('Room').id]));
  assert.match(JSON.stringify(Y.e.find(e => e.id === id)), /"HealthRecordId"/);
  const text = await sent(Y);
  assert.doesNotMatch(text, /HealthRecordId/);
  assert.match(text, /Room_1/);
});

test('a child copied from the logical model without its marked parent does not send the key name from an independent model', async () => {
  for (const pasteFirst of [false, true]) {
    const M = { name: 'Clinic', target: 'postgres', seq: { e: 0, r: 0 }, r: [], e: [table('h', 'HealthRecord'), table('o', 'Room')] };
    assert.ok(addRel(M, 'h', 'o')); syncFks(M);
    M.e[0].sec = { cls: 'restricted' };
    const clip = copyEntities(M, ['o']);
    if (pasteFirst) pasteEntities(M, clip); // into the logical model, then made independent
    materialize(M);
    const Y = mountOwned(M);
    if (!pasteFirst) pasteEntities(Y, clip);
    assert.match(JSON.stringify(Y.e.find(e => e.n === 'Room_1')), /"HealthRecordId"/);
    const text = await sent(Y);
    assert.doesNotMatch(text, /HealthRecordId/, `pasteFirst ${pasteFirst}`);
    assert.match(text, /Room/); // (pasted straight into the independent model, Room_1 is held whole: a copy from the logical model is untraced)
  }
});

test('a table copied from the logical model and classified afterwards is held back', async () => {
  const M = { name: 'Clinic', target: 'postgres', seq: { e: 0, r: 0 }, r: [], e: [table('h', 'HealthRecord', { id: 'hd', n: 'DiagnosisCode', t: 'INT' }), table('o', 'Room')] };
  materialize(M);
  const clip = copyEntities(M, ['h']), Y = mountOwned(M);
  pasteEntities(Y, clip);
  M.e[0].sec = { cls: 'restricted' };
  assert.doesNotMatch(await sent(Y), /DiagnosisCode|HealthRecord/);
});

test('what is held back stays held back when pasted into another project', async () => {
  for (const fromLogical of [false, true]) {
    const a = { name: 'Clinic', target: 'postgres', seq: { e: 0, r: 0 }, r: [], e: [table('h', 'HealthRecord', { id: 'hd', n: 'DiagnosisCode', t: 'INT' }), table('o', 'Room')] };
    assert.ok(addRel(a, 'h', 'o')); syncFks(a);
    if (!fromLogical) materialize(a);
    a.e[0].sec = { cls: 'restricted' };
    const X = fromLogical ? a : mountOwned(a), idOf = n => X.e.find(e => e.n === n).id;
    for (const [names, secret] of [[['HealthRecord'], /DiagnosisCode|HealthRecord/], [['Room'], /HealthRecordId/]]) {
      const b = { name: 'Other', target: 'postgres', seq: { e: 0, r: 0 }, r: [], e: [table('w', 'Ward')] };
      materialize(b);
      const Y = mountOwned(b);
      pasteEntities(Y, copyEntities(X, names.map(idOf)));
      assert.equal(validate(rootOf(Y)), null);
      const text = await sent(Y);
      assert.doesNotMatch(text, secret, `${names} fromLogical ${fromLogical}`);
      assert.match(text, /Ward/);
    }
  }
});

test('a table of unknown origin stays held back when pasted into an unmarked project', async () => {
  for (const legacy of [true, false]) {
    const a = { name: 'Clinic', target: 'postgres', seq: { e: 0, r: 0 }, r: [], e: [table('h', 'HealthRecord', { id: 'hd', n: 'DiagnosisCode', t: 'INT' }), table('o', 'Room')] };
    materialize(a);
    const X = mountOwned(a);
    let name = 'Room';
    if (legacy) { // made independent before origins were recorded, with a column that names no source
      delete a.physical[0].aiOrigins;
      X.e.find(e => e.n === 'Room').a.push({ id: 'c1', n: 'DiagnosisCode', t: 'INT', sourceId: null });
      a.e[0].sec = { cls: 'restricted' };
    } else { // copied from the logical model, classified afterwards
      pasteEntities(X, copyEntities(a, ['h']));
      a.e[0].sec = { cls: 'restricted' };
      name = 'HealthRecord_1';
    }
    const b = { name: 'Other', target: 'postgres', seq: { e: 0, r: 0 }, r: [], e: [table('w', 'Ward')] };
    materialize(b);
    const Y = mountOwned(b);
    pasteEntities(Y, copyEntities(X, [X.e.find(e => e.n === name).id]));
    assert.equal(validate(rootOf(Y)), null);
    const text = await sent(Y);
    assert.doesNotMatch(text, /DiagnosisCode|Room|HealthRecord/, `legacy ${legacy}`);
    assert.match(text, /Ward/);
  }
});

test('the key name of a held pasted table does not leave with its child', async () => {
  for (const logical of [false, true]) for (const step of ['copy', 'detach', 'delete']) {
    const a = { name: 'Clinic', target: 'postgres', seq: { e: 0, r: 0 }, r: [], e: [table('h', 'HealthRecord')] };
    materialize(a);
    const X = mountOwned(a);
    const [held] = pasteEntities(X, copyEntities(a, ['h']));
    a.e[0].sec = { cls: 'restricted' };
    const b = { name: 'Other', target: 'postgres', seq: { e: 0, r: 0 }, r: [], e: [table('w', 'Ward')] };
    if (!logical) materialize(b);
    const Y = logical ? b : mountOwned(b);
    const [parent] = pasteEntities(Y, copyEntities(X, [held]));
    const ward = Y.e.find(e => e.n === 'Ward');
    addRel(Y, parent, ward.id);
    syncFks(Y);
    if (step === 'detach') detachRel(Y, Y.r[0].id);
    else if (step === 'delete') delEntity(Y, parent, { native: true });
    else pasteEntities(Y, copyEntities(Y, [ward.id]));
    assert.equal(validate(rootOf(Y)), null);
    const text = await sent(Y);
    assert.doesNotMatch(text, /HealthRecord/, `logical ${logical}, ${step}`);
    assert.match(text, /Ward/);
  }
});
