// Internal only: success returns a validated candidate and its exact review diff.
const { isMainThread, parentPort, workerData } = require('worker_threads');
const { isMounted, uid, syncFks, syncConcepts, syncPhysical, typeSrc } = require('./model');
const { offThread } = require('./offthread');

const OPS_MAX = 2 * 1024 * 1024;
// Generated foreign keys copy names into every child, so a small list can grow a model far beyond its own size.
const GROWTH_MAX = 8 * 1024 * 1024;
const DEPTH_MAX = 64;
const NOT_JSON = 'Proposal is not JSON';
const jsonBytes = value => Buffer.byteLength(JSON.stringify(value));

const KEY_LOST = 'Proposal stops a primary key being unique';
const KEPT = 'Proposal deletes a column the fix offered to keep';
const FK_RENAME = 'Proposal renames a foreign key column';
const NO_KEY = 'Proposal links from a table with no primary key';
const NO_COLUMNS = 'Proposal adds a table with no columns';
const REVERSED = 'Proposal moves a column into a new child table, so existing rows lose their link to it';

// A foreign key column is the same column however often it is generated.
const sig = a => (a.fk ? `fk:${a.fk.ref}` : a.id);

// Changes that pass the allow-list but would still damage the model or be dropped without a word.
function refuseDamage(before, after, { ops, aliasMap, question = '' }) {
  const columns = m => new Map(m.e.flatMap(e => e.a).map(a => [a.id, a]));
  const now = columns(after);
  for (const e of before.e) {
    const next = after.e.find(x => x.id === e.id), key = e.a.filter(a => a.pk);
    if (!next) continue;
    // The old key columns must still be unique, and not both renamed and retyped into something else.
    const want = new Set(key.map(sig)), same = cols => cols.length === want.size && cols.every(a => a && want.has(sig(a)));
    const kept = key.every(a => next.a.some(b => sig(b) === sig(a) && (a.fk || b.n === a.n || b.t === a.t)));
    if (key.length && !(kept && (same(next.a.filter(a => a.pk)) || (next.ak || []).some(k => same(k.cols.map(id => now.get(id))))
      || want.size === 1 && next.a.some(a => a.uq && want.has(sig(a)))))) throw new Error(KEY_LOST);
  }
  // A link from a keyless table makes no foreign key column, so columns deleted for it are simply lost.
  const keyed = id => after.e.find(e => e.id === id)?.a.some(a => a.pk);
  const old = new Set(before.r.map(r => r.id)), had = new Set(before.e.map(e => e.id));
  for (const r of after.r) if (!old.has(r.id) && !(keyed(r.p) && (r.card !== 'N:M' || keyed(r.c)))) throw new Error(NO_KEY);
  if (after.e.some(e => !had.has(e.id) && !e.a.length)) throw new Error(NO_COLUMNS);
  // Columns may move to a child only when its key is all links (subtype, junction) or it has a date or time that dates the row:
  // one in its key or named like a period (history, satellite). Otherwise it is a lookup such as agency, and the link belongs
  // the other way round, even when the lookup has a date of its own (registered_date).
  // shortcut: period names are English words; a history table dated only by, say, paid_on is refused until the word is added.
  const period = n => /valid|effective|load|chang|record|snapshot|histor|period|(?<![a-z])(?:from|to|until|as_of|start(?:ed)?|end(?:ed)?)(?![a-z])/i
    .test(n.replace(/([a-z])([A-Z])/g, '$1_$2'));
  for (const r of after.r) {
    if (old.has(r.id) || had.has(r.c) || !had.has(r.p)) continue;
    const gone = before.e.find(e => e.id === r.p).a.filter(a => !a.pk && !a.fk && !now.has(a.id));
    const child = after.e.find(e => e.id === r.c), moved = new Set(gone.map(a => a.n.toLowerCase()));
    const dated = child.a.some(a => !moved.has(a.n.toLowerCase()) && /date|time/i.test(typeSrc(after, a).t || '') && (a.pk || period(a.n)));
    if (gone.length && !dated && !child.a.filter(a => a.pk).every(a => a.fk)) throw new Error(REVERSED);
  }
  // "drop it, or make it optional" and "make it optional, or drop it" both offer to keep the column.
  if (/\bor\b[^.]*\b(?:nullable|optional)\b|\b(?:nullable|optional)\b[^.]*\bor\b[^.]*\b(?:drop|delete|remove)/i.test(question)) for (const a of columns(before).values()) {
    if (!now.has(a.id) && !a.fk && new RegExp(`(?<![\\p{L}\\p{N}_])${RegExp.escape(a.n)}(?![\\p{L}\\p{N}_])`, 'iu').test(question)) throw new Error(KEPT);
  }
  for (const op of ops) if (op.op === 'renameAttr') {
    const a = now.get(aliasMap.get(op.a));
    if (a?.fk && a.n !== op.n) throw new Error(FK_RENAME);
  }
}

// Models wrap valid JSON in a code fence. Only a reply that is the fence and nothing else is unwrapped.
const unfence = text => /^\s*```(?:json)?[ \t]*\n([\s\S]*?)\n[ \t]*```\s*$/i.exec(text)?.[1] ?? text;

// The provider's text. Depth is checked first because JSON.parse calls the reviver recursively.
function parseOps(text) {
  if (Buffer.byteLength(text) > OPS_MAX) throw new Error('Proposal JSON exceeds 2 MB.');
  let depth = 0;
  for (const [token] of text.matchAll(/"[^"\\]*(?:\\.[^"\\]*)*"|[[\]{}]/gs)) {
    if (token === '[' || token === '{') { if (++depth > DEPTH_MAX) throw new Error('Proposal JSON is too deep.'); }
    else if (token === ']' || token === '}') depth--;
  }
  return JSON.parse(text, (key, value) => {
    if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('Proposal JSON uses a reserved key.');
    return value;
  });
}

// Resolve sources from the approved document, never from a model-generated quotation.
function explain(ops, lines) {
  const header = ops.shift();
  if (Object.keys(header).some(key => !['why', 'gaps', 'question'].includes(key)) || jsonBytes(header) > 32768) throw new Error(NOT_JSON);
  // A document cannot resolve its own conflict on the user's behalf.
  if (workerData.firstSpec) {
    const required = new Map(), optional = new Map();
    lines.forEach((s, i) => {
      const rule = /\b(\w+)\s+(must (?:reference|belong to|have)|may have no|can have no)\s+(?:exactly one |one |a |an )?(\w+)/i.exec(s);
      if (rule) (rule[2].toLowerCase().startsWith('must') ? required : optional).set(`${rule[1]} ${rule[3]}`.toLowerCase(), i + 1);
    });
    const pair = [...required.keys()].find(k => optional.has(k));
    if (pair || /\byour decision\s*:/i.test(JSON.stringify(header))) {
      header.why = pair ? [{ line: required.get(pair), reason: 'Required relationship' }, { line: optional.get(pair), reason: 'Optional relationship' }]
        : [...new Set(header.why.map(w => w.line))].map(line => ({ line, reason: 'Needs confirmation' }));
      header.gaps = [];
      header.question = pair ? 'Should this relationship be required or optional?' : 'Which rule should I use?';
    }
  }
  const { why, gaps = [], question } = header;
  if (!Array.isArray(why) || !Array.isArray(gaps) || why.length + gaps.length > 500 || !(why.length || gaps.length || question)) throw new Error(NOT_JSON);
  const used = new Set();
  const cite = ({ line, reason }) => {
    if (typeof reason !== 'string' || !reason.trim() || reason.length > 2000) throw new Error(NOT_JSON);
    if (!Number.isInteger(line) || !lines[line - 1]?.trim()) return { line: 0, reason };
    used.add(line);
    return { line, reason };
  };
  const trace = { why: why.map(cite), gaps: gaps.map(cite), question };
  trace.missing = lines.flatMap((s, i) => s.trim() && !/^\s*#{1,6}\s/.test(s) && !used.has(i + 1) ? [i + 1] : []);
  if (question) {
    if (typeof question !== 'string') throw new Error(NOT_JSON);
    ops.length = 0;
  }
  if (/^\s*(?:why|explain|what|how|which)\b/i.test(workerData.question)) ops.length = 0;
  if (ops.some(o => !['addEntity', 'addAttr', 'addRel', 'setAttrType', 'setAttrNull'].includes(o.op) || 'd' in o)) throw new Error(NOT_JSON);
  return { trace };
}

function requireLogical({ namespace, baseModel }) {
  if (namespace !== 'logical' || isMounted(baseModel)) throw new Error('Proposals require the logical model.');
}

// The caller supplies rootOf(M), aliasMap, sentText, scope and switches from its trusted preview.
// Pass the provider's text, or ops already parsed. signal stops the worker.
async function propose(job, signal) {
  requireLogical(job); // mount identity would be lost crossing the thread boundary
  return offThread('ai-worker.js', job, { ms: 10_000, mb: 512, signal });
}

if (isMainThread) module.exports = { propose, NOT_JSON, KEY_LOST, KEPT, FK_RENAME, NO_KEY, NO_COLUMNS, REVERSED };
else {
  try {
    requireLogical(workerData);
    const { baseModel, text, aliasMap } = workerData;
    const ops = text === undefined ? workerData.ops : parseOps(unfence(text));
    if (Array.isArray(ops) && jsonBytes(ops) > OPS_MAX) throw new Error('Proposal JSON exceeds 2 MB.');
    const guidance = workerData.lines && explain(ops, workerData.lines);
    if (guidance && !ops.length) { parentPort.postMessage({ ok: true, reply: guidance }); return; }
    const first = workerData.allowNotes && text !== undefined && Array.isArray(ops) ? ops[0] : undefined;
    const note = key => first && Object.keys(first).length === 1 && typeof first[key] === 'string'
      && first[key].trim() && first[key].length <= 1000 ? first[key].trim() : undefined;
    const clarify = ops?.length === 1 ? note('clarify') : undefined;
    const omitted = note('omitted');
    if (clarify || omitted && ops.length === 1) {
      parentPort.postMessage({ ok: true, reply: { ...(clarify ? { clarify } : { omitted }) } });
      return;
    }
    if (omitted) ops.shift();
    const { record, finish } = require('./ai-invariant').invariant(workerData);
    const candidate = require('./ai-proposal').applyOps({ model: baseModel, ops, aliases: aliasMap, uid, record });
    // Match commit()'s logical normalization before proving it stayed within the allow-list.
    const pending = syncFks(candidate);
    const synced = structuredClone(baseModel), open = new Set(syncFks(synced).map(p => `${p.rel}:${p.key}`)); // gaps the user already had
    const unresolved = pending.find(p => !open.has(`${p.rel}:${p.key}`));
    if (unresolved) throw new Error(`Proposal cannot resolve recursive foreign key at /r/${unresolved.rel}`);
    syncConcepts(candidate); syncPhysical(candidate);
    if (jsonBytes(candidate) > jsonBytes(baseModel) + GROWTH_MAX) throw new Error('Proposal grows the model too much.');
    const reply = finish(candidate);
    refuseDamage(synced, candidate, { ...workerData, ops });
    parentPort.postMessage({ ok: true, reply: { ...reply, ...guidance, ...(omitted && { omitted }) } });
  } catch (e) { parentPort.postMessage({ ok: false, error: e instanceof SyntaxError ? NOT_JSON : String(e?.message || e) }); }
}
