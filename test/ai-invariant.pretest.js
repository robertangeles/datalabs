const test = require('node:test');
const assert = require('node:assert/strict');
const { invariant, pathDiff } = require('../ai-invariant');
const { build, REGISTER } = require('../ai-payload');
const { syncFks } = require('../model');

test('pathDiff aligns logical objects by ID and reports nested changes, removal and reorder', () => {
  const x = { id: 'x', a: [] }, y = { id: 'y', a: [] }, z = { id: 'z', a: [] };
  const before = { e: [x, y, z], other: { 'a/b': [1, 2] } };
  const after = { e: [z, y], other: { 'a/b': [1, 3] } };
  const changes = pathDiff(before, after);
  assert.equal(changes.length, 3);
  for (const row of [
    { path: ['e', 'x'], before: x, after: undefined },
    { path: ['e', '@order'], before: ['y', 'z'], after: ['z', 'y'] },
    { path: ['other', 'a/b', '1'], before: 2, after: 3 },
  ]) assert.ok(changes.some(change => JSON.stringify(change) === JSON.stringify(row)));
});

test('pathDiff detects JSON key-order changes and empty containers', () => {
  const diff = pathDiff({ extra: { a: 1, b: 2 }, old: [] }, { extra: { b: 2, a: 1 }, new: {} });
  assert.deepEqual(diff.map(row => row.path.join('/')), ['extra/@order', 'old', 'new']);
});

test('register sweep accepts exactly the logical direct-edit fields, default-denying future fields', () => {
  const baseModel = { e: [{ id: 'visible', n: 'Visible', d: 'Old', x: 0, y: 0,
    a: [{ id: 'col', n: 'Col', d: 'Old', t: 'int' }] }], r: [] };
  syncFks(baseModel);
  const { aliasMap } = build(baseModel);
  const sentText = new Set(['M.e[0].d', 'M.e[0].a[0].d']); // receipt for the future gate-open payload
  const accepted = [];
  for (const [kind, id, fields, pick, actions, allowed] of [
    ['e', 'visible', Object.keys(REGISTER.E), m => m.e[0], ['renameEntity', 'setEntityDesc'], ['n', 'd']],
    ['a', 'col', Object.keys(REGISTER.A), m => m.e[0].a[0], ['renameAttr', 'setAttrDesc', 'setAttrType', 'setAttrNull'], ['n', 'd', 't', 'nn']],
    ['M', '', Object.keys(REGISTER.M), m => m, [], []],
  ]) for (const field of [...fields, 'zz_future'].filter(f => !['e', 'a', 'r', 'id'].includes(f))) {
    const { record, finish } = invariant({ baseModel, aliasMap, sentText });
    for (const action of actions) record(kind, id, action);
    const after = structuredClone(baseModel);
    pick(after)[field] = field === 'nn' ? true : 'Changed';
    if (allowed.includes(field)) { finish(after); accepted.push(`${kind}.${field}`); }
    else assert.throws(() => finish(after), new RegExp(`/${field}$`), `${kind}.${field}`);
  }
  assert.deepEqual(accepted.sort(), ['a.d', 'a.n', 'a.nn', 'a.t', 'e.d', 'e.n']);
});
