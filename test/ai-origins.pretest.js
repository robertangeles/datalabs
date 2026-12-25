'use strict';
// Compare merge and paste must not let a column that names no source reach AI Assistant (chat payload, MCP) from an independent physical model.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { build } = require('../ai-payload.js');
const { createMcpTools } = require('../mcp-tools.js');
const { materialize } = require('../ddl.js');
const { mountOwned, rootOf, aiView, addRel, syncFks, copyEntities, pasteEntities, activatePhysical, validate } = require('../model.js');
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
