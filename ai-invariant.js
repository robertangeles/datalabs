// Off-thread, local only. A diff row for an inserted/removed subtree includes the entire subtree.
const { excludedRefs, REGISTER } = require('./ai-payload');
const { colNameFor, tableNameFor, entNameProblem, fkLinks, parentKey, separatorLine, validate } = require('./model');

const pointer = path => '/' + path.map(x => String(x).replaceAll('~', '~0').replaceAll('/', '~1')).join('/');
const refuse = path => { throw new Error(`Proposal cannot change ${pointer(path)}`); };
// Descriptions are never sent, so the assistant may not remove one.
const HAS_DESCRIPTION = 'Proposal deletes a described object';
const own = (o, key) => o != null && Object.hasOwn(o, key) ? o[key] : undefined;
const byId = (list, path) => {
  const map = new Map();
  for (const row of list) {
    if (typeof row?.id !== 'string' || map.has(row.id)) refuse(path);
    map.set(row.id, row);
  }
  return map;
};

function pathDiff(before, after) {
  const rows = [];
  const walk = (a, b, path) => {
    if (Object.is(a, b)) return;
    const emit = (p, before, after) => rows.push({ path: p, before, after });
    const order = (x, y) => { if (x.some((key, i) => key !== y[i])) emit([...path, '@order'], x, y); };
    const keyed = path.length === 1 && ['e', 'r'].includes(path[0]) || path.length === 3 && path[0] === 'e' && ['a', 'ak', 'idx'].includes(path[2]);
    if (keyed && Array.isArray(a) && Array.isArray(b)) {
      const x = byId(a, path), y = byId(b, path);
      order([...x.keys()].filter(id => y.has(id)), [...y.keys()].filter(id => x.has(id)));
      for (const id of new Set([...x.keys(), ...y.keys()])) walk(x.get(id), y.get(id), [...path, id]);
    } else if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
      const x = Object.keys(a), y = Object.keys(b);
      if (!Array.isArray(a)) order(x.filter(key => Object.hasOwn(b, key)), y.filter(key => Object.hasOwn(a, key)));
      for (const key of new Set([...x, ...y])) walk(own(a, key), own(b, key), [...path, key]);
    } else emit(path, a, b);
  };
  walk(before, after, []); return rows;
}

const direct = { renameEntity: 'n', renameAttr: 'n', setEntityDesc: 'd', setAttrDesc: 'd', setAttrType: 't', setAttrNull: 'nn' };
const title = { e: 'Entity', a: 'Attr', r: 'Rel' };
function index(model) {
  const result = { e: new Map(), a: new Map(), r: new Map() };
  model.e.forEach((o, i) => {
    result.e.set(o.id, { o, path: ['e', o.id], loc: `M.e[${i}]`, entity: o });
    o.a.forEach((a, j) => result.a.set(a.id, { o: a, path: ['e', o.id, 'a', a.id], loc: `M.e[${i}].a[${j}]`, entity: o }));
  });
  model.r.forEach((o, i) => result.r.set(o.id, { o, path: ['r', o.id], loc: `M.r[${i}]` }));
  return result;
}

function invariant({ baseModel, aliasMap, sentText, scope = null, switches, allowNotes, lines, question = '', latestAdvice = '' }) {
  const before = baseModel, old = index(before), excluded = excludedRefs(before, scope, switches);
  const aliases = { e: new Set(), a: new Set(), r: new Set() };
  for (const [alias, id] of aliasMap) aliases[alias.includes('.') ? 'a' : alias.startsWith('E') ? 'e' : 'r'].add(id);
  const visible = (k, id) => aliases[k].has(id) && !excluded.withheld.has(old[k].get(id)?.o);
  const ops = { e: new Map(), a: new Map(), r: new Map() }, origins = new Map();
  const recorded = (k, id, action) => ops[k].get(id)?.has(action);
  const record = (k, id, action, origin) => {
    const entry = old[k].get(id);
    if (entry && !visible(k, id)) refuse(entry.path);
    if (!ops[k].has(id)) ops[k].set(id, new Set());
    ops[k].get(id).add(action);
    if (origin !== undefined) origins.set(id, origin);
  };
  const added = (k, id) => !old[k].has(id) && recorded(k, id, 'add' + title[k]);
  const removed = (k, id) => recorded(k, id, 'del' + title[k]);
  const textSent = (entry, field) => own(entry?.o, field) === undefined || sentText?.has(`${entry.loc}.${field}`);
  const held = new Map();
  function holdDescription(k, id, proposed) {
    const entry = old[k].get(id);
    if (!allowNotes || lines || textSent(entry, 'd')) return false;
    if (separatorLine(proposed)) throw new Error('Invalid proposal model: invalid description');
    if (!held.has(entry)) held.set(entry, { k, id, text: new Set([entry.o.d]) });
    held.get(entry).text.add(proposed);
    return true;
  }
  function descriptionOmissions() {
    if (!held.size) return {};
    const notes = [], heldText = new Set();
    let coupled = ops.r.size > 0 || ['e', 'a'].some(kind => [...ops[kind].keys()].some(key => removed(kind, key))) ||
      /\b(?:if|unless|provided that|together|all[ -]or[ -]nothing|depends? on)\b/i.test(question) ||
      /\b(?:all[ -]or[ -]nothing|both or neither|only if[^.\n]*\bdescriptions?)\b/i.test(latestAdvice);
    for (const [entry, { k, id, text }] of held) {
      // Operations on the same object may describe one change in meaning, not two independent edits.
      coupled ||= [...ops[k].get(id)].some(op => op !== `set${title[k]}Desc`);
      const label = [k === 'a' ? entry.entity.n : undefined, entry.o.n].filter(Boolean).join('.').slice(0, 160);
      notes.push(`Description of ${label}: its current text was not sent to the assistant, so it stays as it is. Edit it yourself if needed.`);
      for (const value of text) for (const line of value.split(/\r\n?|\n/)) if (line.trim()) heldText.add(line.trim());
    }
    if (coupled) notes.push('The other changes could not be separated safely. Ask for the independent edits on their own.');
    return { notes, heldText, coupled };
  }

  function finish(after) {
    const next = index(after), changes = pathDiff(before, after);
    const goneR = new Set([...old.r].filter(([id, { o }]) => removed('r', id) || removed('e', o.p) || removed('e', o.c)).map(([id]) => id));
    const goneA = new Set([...old.a].filter(([id, { entity }]) => removed('a', id) || removed('e', entity.id)).map(([id]) => id));
    const newKeys = new Set([...next.a.keys()].filter(id => added('a', id))), newFk = new Set();
    const renamed = new Set([...old.a.keys()].filter(id => recorded('a', id, 'renameAttr')));
    for (let progress = true; progress;) {
      progress = false;
      for (const [id, { o }] of old.a) {
        const links = fkLinks(o);
        if (!goneA.has(id) && !next.a.has(id) && !o.fk?.nat && links.length && links.every(l => goneR.has(l.rel) || goneA.has(l.ref))) {
          goneA.add(id); progress = true;
        }
      }
      for (const [id, { o }] of next.a) {
        const links = fkLinks(o);
        if (!old.a.has(id) && !added('a', id) && !newFk.has(id) && links.length && links.every(l => added('r', l.rel) || newKeys.has(l.ref))) {
          newFk.add(id); newKeys.add(id); progress = true;
        }
        const parent = links[0]?.ref;
        if (old.a.has(id) && !renamed.has(id) && !links[0]?.role && renamed.has(parent) && o.n === next.a.get(parent)?.o.n) {
          renamed.add(id); progress = true;
        }
      }
    }
    const extendedScope = scope === null ? null : new Set([...scope, ...[...next.e.keys()].filter(id => added('e', id))]);
    const post = excludedRefs(after, extendedScope, switches);
    const named = (kind, id, o, path) => {
      if (kind === 'e' && entNameProblem(after, o.n, id)) refuse(path);
      const same = new RegExp(`^${RegExp.escape(o.n)}(?![\\s\\S])`, 'iu');
      if ([...excluded.names].some(n => same.test(n))) refuse(path);
    };
    const known = (kind, id) => visible(kind, id) || added(kind, id) || kind === 'a' && newFk.has(id);
    const groups = ['Deletions', 'Renames', 'Changes', 'Additions', 'Descriptions'].map(label => ({ label, rows: [] }));
    const entityName = id => next.e.get(id)?.o.n ?? old.e.get(id)?.o.n;
    function review(group, row, kind, info, name = info?.o.n) {
      const entityId = info?.entity?.id ?? info?.o.p;
      if (kind === 'r') name = `${entityName(info.o.p)} → ${entityName(info.o.c)}`;
      groups[group].rows.push({ ...row, kind, path: pointer(row.path), entityId, entityName: entityName(entityId), name });
    }
    const checkedKeys = new Set();
    function keyCascade(row, entry, fresh, field) {
      const path = [...entry.path, field], keyPath = pointer(path);
      if (!checkedKeys.has(keyPath)) {
        const oldKeys = entry.o[field], expected = [];
        if (!Array.isArray(oldKeys)) refuse(path);
        for (const key of oldKeys) {
          const cols = key.cols.filter(id => !goneA.has(id) || next.a.has(id));
          if (cols.length === key.cols.length) { expected.push(key); continue; }
          if (excluded.withheld.has(key) || key.cols.some(id => !visible('a', id))) refuse([...path, key.id]);
          if (field === 'idx' && cols.length) expected.push({ ...key, cols });
          else for (const prop of Object.keys(key)) if (own(REGISTER.Key, prop)?.cls !== 'S') refuse([...path, key.id, prop]);
        }
        if (JSON.stringify(expected) !== JSON.stringify(fresh.o[field])) refuse(row.path);
        checkedKeys.add(keyPath);
      }
      const id = row.path[3], name = (entry.o[field] || []).find(key => key.id === id)?.n;
      review(row.after === undefined && row.path.length === 4 ? 0 : 2, row, field, fresh, name);
    }
    // Check each leaf in an atomic insert/delete, not just its containing object's ID.
    function objectFields(k, info, creating) {
      const { o, path } = info;
      // syncFks copies the parent key's text onto the foreign key it generates, and records it in fk.ns.
      const parent = creating && k === 'a' && newFk.has(o.id) ? next.a.get(fkLinks(o)[0].ref)?.o : undefined;
      const copied = (field, value) => ['d', 'note'].includes(field) && value === parent?.[field];
      for (const [field, value] of Object.entries(o)) {
        const p = [...path, field];
        if (k === 'e' && field === 'a') continue; // checked as individual attribute objects below
        if (field === 'd' && (k !== 'r' || !creating) && textSent(creating ? undefined : info, field) && !(creating && newFk.has(o.id))) continue;
        if (copied(field, value)) continue;
        if (field === 'd' && !creating) throw new Error(HAS_DESCRIPTION);
        if (field === 'no' && k !== 'a' || k === 'e' && ['x', 'y'].includes(field) && (!creating || value === 0)) continue;
        const allowed = { e: 'id n', a: 'id n t pk nn fk', r: 'id p c ident card opt copt cd' };
        const rule = own(REGISTER[k.toUpperCase()], field);
        if (rule?.cls !== 'S' || creating && !allowed[k].split(' ').includes(field)) refuse(p);
        // Only these structured S fields may be removed/created; check their children too.
        if (field === 'fk') {
          for (const key of Object.keys(value)) if (!['rel', 'ref', 'role', 'also'].includes(key) &&
            !(key === 'ns' && Object.entries(value.ns).every(([f, v]) => copied(f, v)))) refuse([...p, key]);
          for (const [i, link] of (value.also || []).entries()) for (const key of Object.keys(link))
            if (own(REGISTER.FKLink, key)?.cls !== 'S') refuse([...p, 'also', i, key]);
        } else if (field === 'pt') for (const key of Object.keys(value)) {
          if (own(REGISTER.Types, key)?.cls !== 'S') refuse([...p, key]);
        } else if (k === 'e' && ['idx', 'ak'].includes(field) && Array.isArray(value)) for (const key of value) {
          if (excluded.withheld.has(key) || key.cols.some(id => !visible('a', id))) refuse([...p, key.id]);
          for (const prop of Object.keys(key)) if (own(REGISTER.Key, prop)?.cls !== 'S') refuse([...p, key.id, prop]);
        } else if (value && typeof value === 'object' && field !== 'sk') refuse(p);
      }
    }
    function structural(row, k, id, entry, fresh) {
      const creating = !entry, info = fresh ?? entry;
      if (creating ? !(added(k, id) || k === 'a' && newFk.has(id)) || post.withheld.has(fresh.o) :
        !visible(k, id) || !(k === 'r' ? goneR.has(id) : k === 'a' ? goneA.has(id) : removed('e', id))) refuse(row.path);
      objectFields(k, info, creating);
      if (creating && (k === 'e' || k === 'a')) named(k, id, info.o, [...row.path, 'n']);
      if (creating && k === 'r') for (const [i, field] of ['p', 'c'].entries())
        if (!known('e', info.o[field]) || info.o[field] !== origins.get(id)?.[i]) refuse([...row.path, field]);
      if (creating && k === 'a') {
        if (!known('e', info.entity.id) || added('a', id) && (info.entity.id !== origins.get(id) || Object.hasOwn(info.o, 'fk'))) refuse(row.path);
        for (const l of fkLinks(info.o)) {
          const rel = next.r.get(l.rel)?.o;
          if (!rel || !known('r', l.rel) || !known('a', l.ref) || rel.c !== info.entity.id ||
            rel.p !== next.a.get(l.ref)?.entity.id || !parentKey(after, rel).some(a => a.id === l.ref)) refuse([...row.path, 'fk']);
        }
      }
      if (k === 'e') for (const a of info.o.a) {
        const child = (creating ? next : old).a.get(a.id);
        structural({ path: child.path, before: creating ? undefined : a, after: creating ? a : undefined }, 'a', a.id, creating ? undefined : child, creating ? child : undefined);
      }
      review(creating ? 3 : 0, row, k, info);
    }
    for (const row of changes) {
      const [collection, id, sub, aid, leaf] = row.path;
      // Only the commit-assigned numbers of newly created entities/relationships can advance these counters.
      if (collection === 'seq' && row.path.length === 2 && ['e', 'r'].includes(id)) {
        const maxNew = [...next[id]].reduce((max, [key, info]) => added(id, key) ? Math.max(max, info.o.no) : max, 0);
        if (!(maxNew > row.before && maxNew === row.after)) refuse(row.path);
        review(2, row, 'seq'); continue;
      }
      const k = collection === 'e' && sub === 'a' ? 'a' : collection;
      if (!Object.hasOwn(title, k)) refuse(row.path);
      const key = k === 'a' ? aid : id, entry = old[k].get(key), fresh = next[k].get(key);
      const field = k === 'a' ? leaf : sub;
      if ((!entry || !fresh) && !field && (entry || fresh)) { structural(row, k, key, entry, fresh); continue; }
      if (!entry || !fresh || !visible(k, key) || post.withheld.has(fresh.o)) refuse(row.path);
      if (k === 'e' && ['idx', 'ak'].includes(field)) { keyCascade(row, entry, fresh, field); continue; }
      if (row.path.length !== entry.path.length + 1) refuse(row.path);
      if (field === 'pn' && !row.before && recorded(k, key, 'retainPhysicalName') && row.after === (k === 'a' ? colNameFor : tableNameFor)(entry.o)) continue;
      const directEdit = [...(ops[k].get(key) || [])].some(op => own(direct, op) === field);
      if (!directEdit && !(k === 'a' && field === 'n' && renamed.has(key)) || field === 'd' && !textSent(entry, field)) refuse(row.path);
      if (field === 'n') named(k, key, fresh.o, row.path);
      review(field === 'd' ? 4 : field === 'n' ? 1 : 2, row, k, fresh);
    }
    const invalid = validate(after);
    if (invalid) throw new Error(`Invalid proposal model: ${invalid}`);
    return { model: after, groups, counts: Object.fromEntries(groups.map(g => [g.label, g.rows.length])) };
  }
  return { record, finish, holdDescription, descriptionOmissions };
}

module.exports = { pathDiff, invariant, HAS_DESCRIPTION };
