const test = require('node:test');
const assert = require('node:assert/strict');

function fixture() {
  const model = {
    e: [
      { id: 'customer-id', n: 'Customer', d: 'Private description', x: 1, y: 2, a: [{ id: 'key-id', n: 'Key', t: 'int', pk: true }] },
      { id: 'order-id', n: 'Order', x: 3, y: 4, a: [] },
      { id: 'excluded-id', n: 'Excluded', x: 5, y: 6, a: [], sec: { pii: true } },
    ],
    r: [{ id: 'relation-id', p: 'customer-id', c: 'order-id', ident: false, opt: true, card: '1:N' }],
    options: { unrelated: ['keep'] },
  };
  const aliases = new Map([['E1', 'customer-id'], ['E1.1', 'key-id'], ['E2', 'order-id'], ['R1', 'relation-id']]);
  let calls = 0;
  return { model, aliases, uid: () => `new-${++calls}`, calls: () => calls };
}

const { applyOps } = require('../ai-proposal');

test('proposal string limits count UTF-8 bytes and run before editing', () => {
  const input = fixture(), before = structuredClone(input.model);
  for (const [op, field, max] of [
    [{ op: 'renameAttr', a: 'E1.1' }, 'n', 1024],
    [{ op: 'setEntityDesc', e: 'E1' }, 'd', 16_384],
    [{ op: 'setAttrType', a: 'E1.1' }, 't', 256],
    [{ op: 'addEntity', n: 'Invoice' }, 'ref', 128],
  ]) {
    const value = 'é'.repeat(max / 2);
    assert.doesNotThrow(() => applyOps({ ...fixture(), ops: [{ ...op, [field]: value }] }));
    const ops = [{ op: 'addEntity', n: 'Invoice', ref: 'invoice' }, { ...op, [field]: `${value}x` }];
    assert.throws(() => applyOps({ ...input, ops }), /size limit/);
  }
  assert.equal(input.calls(), 0);
  assert.deepEqual(input.model, before);
});

test('proposals refuse invisible characters but allow international names and multiline descriptions', () => {
  const input = fixture();
  const op = { op: 'addEntity', ref: 'invoice', n: 'Facturé', d: 'Ligne 1\r\nLigne 2\t' };
  assert.doesNotThrow(() => applyOps({ ...input, ops: [op] }));
  for (const ch of ['\u00ad', '\u200b', '\u202e', '\u2066', '\u2028', '\ud800', '\ud800\t\udc00']) {
    for (const field of ['n', 'd']) {
      assert.throws(() => applyOps({ ...input, ops: [{ ...op, [field]: `Plain${ch}text` }] }), /invisible or control character/);
    }
  }
});

test('addEntity assigns an injected ID and edits a deep copy of the full model', () => {
  const input = fixture();
  const ops = [{ op: 'addEntity', ref: 'item', n: 'Item', d: 'New entity' }];
  const before = structuredClone({ model: input.model, aliases: input.aliases, ops });
  const after = applyOps({ ...input, ops });
  assert.deepEqual(after.e.at(-1), { id: 'new-1', n: 'Item', d: 'New entity', x: 0, y: 0, a: [] });
  assert.equal(input.calls(), 1);
  assert.deepEqual(after.e.slice(0, 3), before.model.e);
  assert.deepEqual(after.r, before.model.r);
  assert.notEqual(after.e[0].a[0], input.model.e[0].a[0]);
  assert.notEqual(after.options.unrelated, input.model.options.unrelated);
  assert.deepEqual({ model: input.model, aliases: input.aliases, ops }, before);
});

for (const [op, args, pick, field, expected] of [
  ['renameEntity', { e: 'E1', n: 'Client' }, m => m.e[0], 'n', 'Client'],
  ['setEntityDesc', { e: 'E1', d: '' }, m => m.e[0], 'd', ''],
  ['renameAttr', { a: 'E1.1', n: 'New key' }, m => m.e[0].a[0], 'n', 'New key'],
  ['setAttrType', { a: 'E1.1', t: 'bigint' }, m => m.e[0].a[0], 't', 'bigint'],
  ['setAttrNull', { a: 'E1.1', nn: false }, m => m.e[0].a[0], 'nn', false],
  ['setAttrDesc', { a: 'E1.1', d: 'Key description' }, m => m.e[0].a[0], 'd', 'Key description'],
]) {
  test(`${op} edits the named field on its alias`, () => {
    const input = fixture();
    const after = applyOps({ ...input, ops: [{ op, ...args }] });
    const expectedModel = structuredClone(input.model);
    pick(expectedModel)[field] = expected;
    assert.deepEqual(after, expectedModel);
    assert.equal(input.calls(), 0);
  });
}

test('addAttr and edits resolve earlier same-list refs, without adding aliases', () => {
  const input = fixture();
  const ops = [
    { op: 'addEntity', ref: 'item', n: 'Item' },
    { op: 'addAttr', e: 'item', ref: 'col', n: 'Code', t: 'int', nn: true, pk: true, d: 'Key' },
    { op: 'renameAttr', a: 'col', n: 'Item code' },
    { op: 'renameEntity', e: 'item', n: 'Line item' },
  ];
  const after = applyOps({ ...input, ops });
  assert.equal(after.e.at(-1).n, 'Line item');
  assert.deepEqual(after.e.at(-1).a, [{ id: 'new-2', n: 'Item code', t: 'int', nn: true, pk: true, d: 'Key' }]);
  assert.deepEqual([...input.aliases], [...fixture().aliases]);
  assert.throws(() => applyOps({ ...input, model: after, ops: [ops.at(-1)] }), /reference/);
});

const district = { op: 'addEntity', ref: 'NewDistrict', n: 'District' };
const districtKey = { op: 'addAttr', e: 'District', ref: 'NewDistrictDistrictId', n: 'district_id', t: 'INTEGER', pk: true };

test('a new entity key can refer to its unique name instead of its same-list ref', () => {
  const input = fixture(), before = structuredClone(input.model);
  const after = applyOps({ ...input, ops: [district, districtKey] });
  assert.deepEqual(after.e.at(-1), {
    id: 'new-1', n: 'District', x: 0, y: 0, a: [{ id: 'new-2', n: 'district_id', t: 'INTEGER', pk: true }],
  });
  assert.deepEqual(input.model, before);
});

test('a name cannot stand in for an existing, ambiguous, forward or reserved reference', () => {
  for (const ops of [
    [{ ...districtKey, e: 'Excluded' }],
    [{ ...district, n: 'Excluded' }, { ...districtKey, e: 'Excluded' }],
    [district, { ...district, ref: 'OtherDistrict' }, districtKey],
    [districtKey, district],
    [district, { ...districtKey, e: 'district' }],
    [{ ...district, n: 'E99' }, { ...districtKey, e: 'E99' }],
    [{ ...district, n: 'new-1' }, { ...districtKey, e: 'new-1' }],
    [{ ...district, n: 'Customer' }, { ...districtKey, e: 'Customer' }, { op: 'delEntity', e: 'NewDistrict' }],
    [district, { op: 'delEntity', e: 'District' }],
    [district, { ...districtKey, e: 'NewDistrict' }, { ...district, n: 'NewDistrictDistrictId', ref: 'Other' },
      { ...districtKey, e: 'NewDistrictDistrictId', ref: 'OtherKey' }],
  ]) assert.throws(() => applyOps({ ...fixture(), ops }), /unknown or invalid reference/);
});

test('addRel resolves alias and same-list endpoints without materializing FKs', () => {
  const input = fixture();
  const ops = [
    { op: 'addEntity', ref: 'item', n: 'Item' },
    { op: 'addRel', p: 'E1', c: 'item', ident: true, card: '1:1', opt: false },
    { op: 'addRel', p: 'E2', c: 'item' },
  ];
  const after = applyOps({ ...input, ops });
  assert.deepEqual(after.r.slice(1), [
    { id: 'new-2', p: 'customer-id', c: 'new-1', ident: true, card: '1:1', opt: false },
    { id: 'new-3', p: 'order-id', c: 'new-1', ident: false, card: '1:N', opt: false },
  ]);
  assert.deepEqual(after.e.at(-1).a, []);
  assert.equal(after.seq, undefined);
});

for (const [op, args, count] of [
  ['delEntity', { e: 'E1' }, [2, 0, 0]],
  ['delAttr', { a: 'E1.1' }, [3, 1, 0]],
  ['delRel', { r: 'R1' }, [3, 0, 1]],
]) {
  test(`${op} uses the model's deletion cascade`, () => {
    const input = fixture();
    input.model.e[1].a.push({ id: 'fk-id', n: 'Key', pk: false, fk: { rel: 'relation-id', ref: 'key-id' } });
    input.model.e[1].idx = [{ id: 'index-id', n: 'Lookup', cols: ['fk-id'], uq: false }];
    const after = applyOps({ ...input, ops: [{ op, ...args }] });
    assert.deepEqual([after.e.length, after.r.length, after.e.reduce((n, e) => n + e.a.length, 0)], count);
    assert.deepEqual(after.e.find(e => e.id === 'order-id').idx, []);
    assert.equal(input.model.e[1].idx[0].cols[0], 'fk-id');
  });
}

const rename = e => ({ op: 'renameEntity', e, n: 'Changed' });
const add = ref => ({ op: 'addEntity', ref, n: 'New entity' });
for (const [label, rejected, error] of [
  ['unknown operation', [{ op: 'replaceModel' }], /unknown operation/],
  ['unknown alias', [rename('E99')], /reference/],
  ['raw entity ID', [rename('customer-id')], /reference/],
  ['raw attribute ID', [{ op: 'delAttr', a: 'key-id' }], /reference/],
  ['raw relationship ID', [{ op: 'delRel', r: 'relation-id' }], /reference/],
  ['raw endpoint ID', [{ op: 'addRel', p: 'E1', c: 'excluded-id' }], /reference/],
  ['raw newly allocated ID', [add('new-entity'), rename('new-1')], /reference/],
  ['wrong alias kind', [rename('E1.1')], /reference/],
  ['wrong same-list ref kind', [add('item'), { op: 'delAttr', a: 'item' }], /reference/],
  ['forward ref', [rename('later'), add('later')], /reference/],
  ['duplicate same-list ref', [add('item'), add('item')], /already.*use/],
  ['alias shadowing', [add('E1')], /already.*use/],
  ['raw ID as a ref', [add('excluded-id')], /already.*use/],
  ['ref after deletion', [add('item'), { op: 'delEntity', e: 'item' }, rename('item')], /reference/],
  ['alias to an attribute removed by cascade', [{ op: 'delEntity', e: 'E1' }, { op: 'delAttr', a: 'E1.1' }], /reference/],
  ['identity ring', [{ op: 'addRel', p: 'E1', c: 'E2', ident: true }, { op: 'addRel', p: 'E2', c: 'E1', ident: true }], /identifying/],
  ['extra governance field', [{ ...rename('E1'), sec: { pii: false } }], /unexpected field/],
  ['extra raw ID', [{ ...add('item'), id: 'source-id' }], /unexpected field/],
  ['prototype key', [JSON.parse('{"op":"renameEntity","e":"E1","n":"Changed","__proto__":{"polluted":true}}')], /unexpected field/],
  ['inherited operation fields', [Object.create(rename('E1'))], /plain object/],
  ['missing required field', [{ op: 'setAttrDesc', a: 'E1.1' }], /missing d/],
  ['invalid boolean', [{ op: 'setAttrNull', a: 'E1.1', nn: 'false' }], /invalid nn/],
  ['invalid cardinality', [{ op: 'addRel', p: 'E1', c: 'E2', card: '2:4' }], /invalid card/],
]) {
  test(`rejects ${label} atomically after a valid edit`, () => {
    const input = fixture();
    const ops = [rename('E2'), ...rejected];
    const before = structuredClone({ model: input.model, aliases: input.aliases, ops });
    assert.throws(() => applyOps({ ...input, ops }), error);
    assert.deepEqual({ model: input.model, aliases: input.aliases, ops }, before);
    assert.equal(Object.hasOwn(Object.prototype, 'polluted'), false);
  });
}

test('the limit is 500 operations; 501 fails before allocating any IDs', () => {
  const input = fixture();
  const ops = Array.from({ length: 501 }, (_, i) => add(`ref-${i}`));
  assert.throws(() => applyOps({ ...input, ops }), /500/);
  assert.equal(input.calls(), 0);
  assert.deepEqual(input.model, fixture().model);
  assert.equal(applyOps({ ...input, ops: ops.slice(0, 500) }).e.length, 503);
  assert.equal(input.calls(), 500);
});

test('an attribute alias cannot target an entity with the same underlying ID', () => {
  const input = fixture();
  input.model.e[0].a[0].id = 'excluded-id';
  input.aliases.set('E1.1', 'excluded-id');
  assert.throws(() => applyOps({ ...input, ops: [rename('E1.1')] }), /reference/);
  const after = applyOps({ ...input, ops: [{ op: 'renameAttr', a: 'E1.1', n: 'Allowed' }] });
  assert.equal(after.e[0].a[0].n, 'Allowed');
  assert.deepEqual(after.e[2], input.model.e[2]);
});

test('a string that is both a preview alias and a raw model ID is refused', () => {
  const input = fixture();
  input.model.e[2].id = 'E1';
  assert.throws(() => applyOps({ ...input, ops: [rename('E1')] }), /reference/);
});

test('rejects an injected ID that collides with any existing object', () => {
  const input = fixture();
  input.model.diagrams = [{ id: 'diagram-id', n: 'Diagram', objs: [] }];
  for (const id of ['customer-id', 'diagram-id', 'E1', 'item']) {
    assert.throws(() => applyOps({ ...input, uid: () => id, ops: [add('item')] }), /ID/);
  }
});
