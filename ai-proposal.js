// Closed logical proposal operations. The caller supplies the full root model and preview aliasMap.
const { colNameFor, tableNameFor, delAttr, delEntity, delRel, identRing, parentKey } = require('./model');

const maxStringBytes = { n: 1024, d: 16_384, t: 256 };
const invisible = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const nonBlank = v => typeof v === 'string' && v.trim().length > 0;
const text = v => typeof v === 'string';
const flag = v => typeof v === 'boolean';
const cardinality = v => ['1:N', '1:1', 'N:M'].includes(v);
const schemas = {
  addEntity: [{ ref: nonBlank, n: nonBlank }, { d: text }],
  renameEntity: [{ e: nonBlank, n: nonBlank }],
  setEntityDesc: [{ e: nonBlank, d: text }],
  delEntity: [{ e: nonBlank }],
  addAttr: [{ e: nonBlank, ref: nonBlank, n: nonBlank, t: nonBlank }, { pk: flag, nn: flag, d: text }],
  renameAttr: [{ a: nonBlank, n: nonBlank }],
  setAttrType: [{ a: nonBlank, t: nonBlank }],
  setAttrNull: [{ a: nonBlank, nn: flag }],
  setAttrDesc: [{ a: nonBlank, d: text }],
  delAttr: [{ a: nonBlank }],
  addRel: [{ p: nonBlank, c: nonBlank }, { ident: flag, card: cardinality, opt: flag }],
  delRel: [{ r: nonBlank }],
};
// ai-payload's numbered aliases also distinguish kinds, even if real IDs overlap across kinds.
const aliasKind = { e: /^E[1-9]\d*$/, a: /^E[1-9]\d*\.[1-9]\d*$/, r: /^R[1-9]\d*$/ };
// DR-16: only fixed schema labels may leave the worker in a field-specific refusal.
const forbiddenFields = new Map(Object.entries({
  sec: 'e.sec', steward: 'steward', gr: 'gr', cmt: 'cmt', att: 'att', tags: 'tags', dng: 'dng',
  def: 'a.def', ck: 'e.ck', sql: 'v.sql', procs: 'M.procs', pre: 'e.pre', systems: 'M.systems', au: 'M.au',
}));
const forbiddenField = key => forbiddenFields.get(key);

function readOp(raw, index) {
  const bad = message => { throw new Error(`Invalid proposal op ${index + 1}: ${message}`); };
  if (!raw || typeof raw !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(raw))) bad('expected a plain object');
  const fields = Object.getOwnPropertyDescriptors(raw);
  const name = fields.op?.value;
  if (typeof name !== 'string' || !Object.hasOwn(schemas, name)) bad('unknown operation');
  const [required, optional = {}] = schemas[name];
  const op = { __proto__: null, op: name };
  for (const key of Reflect.ownKeys(fields)) {
    if (key === 'op') continue;
    // Models often send a column deletion's alias as "e", and null for a field they leave out.
    const misnamed = name === 'delAttr' && key === 'e';
    if (misnamed && Object.hasOwn(fields, 'a') || fields[key].value === null && Object.hasOwn(optional, key)) continue;
    if (misnamed) { op.a = fields.e.value; if (!schemas.delAttr[0].a(op.a)) bad('invalid a'); continue; }
    const check = Object.hasOwn(required, key) ? required[key] : Object.hasOwn(optional, key) ? optional[key] : null;
    if (!check) bad(name === 'addRel' && key === 'd' ? 'link description not allowed'
      : forbiddenField(key) ? `unexpected field: ${key}` : 'unexpected field');
    const { value } = fields[key];
    if (typeof value === 'string' && Buffer.byteLength(value) > (maxStringBytes[key] ?? 128)) bad(`${key} exceeds size limit`);
    if (!Object.hasOwn(fields[key], 'value') || !check(value)) bad(`invalid ${key}`);
    // Keep code units separated so permitted whitespace cannot hide an unpaired surrogate.
    if (typeof value === 'string' && invisible.test(key === 'd' ? value.replace(/[\t\n\r]/g, ' ') : value)) {
      bad(`${key} contains an invisible or control character`);
    }
    op[key] = value;
  }
  for (const key of Object.keys(required)) if (!Object.hasOwn(op, key)) bad(`missing ${key}`);
  return { op, bad };
}

function modelIds(model) {
  const ids = new Set(), seen = new WeakSet(), todo = [model];
  while (todo.length) {
    const o = todo.pop();
    if (o === null || typeof o !== 'object' || seen.has(o)) continue;
    seen.add(o);
    if (Object.hasOwn(o, 'id') && typeof o.id === 'string') ids.add(o.id);
    for (const child of Object.values(o)) if (child !== null && typeof child === 'object') todo.push(child);
  }
  return ids;
}

function findObject(model, kind, id) {
  if (kind !== 'a') return model[kind].find(o => o.id === id);
  for (const e of model.e) {
    const a = e.a.find(o => o.id === id);
    if (a) return a;
  }
}

function applyOps({ model, ops, aliases, uid, preservePhysical = false, record = () => {}, holdDescription = () => false }) {
  if (!Array.isArray(ops) || ops.length > 500) throw new Error('Expected a list of at most 500 proposal operations');
  if (!Array.isArray(model?.e) || !Array.isArray(model?.r) || !(aliases instanceof Map) || typeof uid !== 'function') {
    throw new Error('Expected a root model, preview alias map and ID allocator');
  }
  const checked = Array.from(ops, readOp); // Validate every operation's fields before cloning or allocating IDs.
  const after = structuredClone(model), refs = new Map(), ids = modelIds(after), columns = new Set(), links = new Set();
  const existingNames = new Set(model.e.map(e => e.n)), newEntities = new Set();
  for (const { op, bad } of checked) {
    const target = (kind, token) => {
      const ref = refs.get(token);
      let id = ref ? (ref.kind === kind ? ref.id : undefined)
        : (!ids.has(token) && aliasKind[kind].test(token) ? aliases.get(token) : undefined);
      // A column may name its newly added owner, but never resolve an existing entity by name.
      if (op.op === 'addAttr' && !ref && !ids.has(token) && !aliases.has(token) && !existingNames.has(token)
        && !Object.values(aliasKind).some(pattern => pattern.test(token))) {
        const matches = after.e.filter(e => e.n === token);
        if (matches.length === 1 && newEntities.has(matches[0].id)) id = matches[0].id;
      }
      const object = typeof id === 'string' && findObject(after, kind, id);
      if (!object) bad('unknown or invalid reference');
      record(kind, id, op.op);
      return object;
    };
    const allocate = (kind, ref, origin) => {
      if (ref !== undefined && (refs.has(ref) || aliases.has(ref) || ids.has(ref))) bad('ref already in use');
      const id = uid();
      if (typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id) || ids.has(id) || aliases.has(id) || refs.has(id) || id === ref) {
        bad('ID allocator did not return a fresh ID');
      }
      ids.add(id);
      record(kind, id, op.op, origin);
      if (ref !== undefined) refs.set(ref, { kind, id });
      return id;
    };
    const { e, a, r, ref, n, t, d, pk = false, nn, ident = false, card = '1:N', opt = false } = op;
    const describe = (kind, token) => {
      const object = target(kind, token);
      if (!holdDescription(kind, object.id, d)) object.d = d;
    };
    const rename = (kind, object, physicalName) => {
      if (preservePhysical && aliases.has(kind === 'e' ? e : a) && !object.pn && physicalName(object) !== physicalName({ ...object, n })) {
        record(kind, object.id, 'retainPhysicalName');
        object.pn = physicalName(object);
      }
      object.n = n;
    };
    switch (op.op) {
      case 'addEntity': {
        const id = allocate('e', ref);
        newEntities.add(id);
        after.e.push({ id, n, x: 0, y: 0, a: [], ...(d === undefined ? {} : { d }) });
        break;
      }
      case 'renameEntity': rename('e', target('e', e), tableNameFor); break;
      case 'setEntityDesc': describe('e', e); break;
      case 'delEntity': delEntity(after, target('e', e).id); break;
      case 'addAttr': {
        const owner = target('e', e);
        const id = allocate('a', ref, owner.id);
        columns.add(id);
        owner.a.push({ id, n, t, pk, ...(nn === undefined ? {} : { nn }), ...(d === undefined ? {} : { d }) });
        break;
      }
      case 'renameAttr': rename('a', target('a', a), colNameFor); break;
      case 'setAttrType': target('a', a).t = t; break;
      case 'setAttrNull': target('a', a).nn = nn; break;
      case 'setAttrDesc': describe('a', a); break;
      case 'delAttr': delAttr(after, target('a', a).id); break;
      case 'addRel': {
        const p = target('e', op.p).id, c = target('e', op.c).id;
        if (ident && card !== 'N:M' && identRing(after, p, c)) bad('identifying relationship cycle');
        // Stage only the relationship. The worker's normalisation materialises its foreign keys.
        const id = allocate('r', undefined, [p, c]);
        links.add(id);
        after.r.push({ id, p, c, ident, card, opt });
        break;
      }
      case 'delRel': delRel(after, target('r', r).id); break;
    }
  }
  // A model often adds the foreign key column as well as the relationship, which would create it twice.
  // The relationship's own column stays; a key or optional column sets the relationship to match.
  for (const rel of after.r) {
    if (!links.has(rel.id) || rel.p === rel.c || rel.card === 'N:M') continue;
    const child = findObject(after, 'e', rel.c);
    if (!child) continue;
    for (const key of parentKey(after, rel)) {
      const name = String(key.n).toLowerCase();
      if (name === 'id') continue; // every table may have its own "id"
      const i = child.a.findIndex(x => columns.has(x.id) && String(x.n).toLowerCase() === name);
      if (i < 0) continue;
      const [column] = child.a.splice(i, 1);
      if (column.pk) {
        if (identRing(after, rel.p, rel.c, rel.id)) throw new Error('Invalid proposal: identifying relationship cycle');
        rel.ident = true;
      } else if (column.nn === false) rel.opt = true;
    }
  }
  return after;
}

module.exports = { applyOps, forbiddenField };
