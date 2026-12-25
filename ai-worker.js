// Internal only: success returns a validated candidate and its exact review diff.
const { isMainThread, parentPort, workerData } = require('worker_threads');
const { isMounted, uid, syncFks, syncConcepts, syncPhysical } = require('./model');
const { offThread } = require('./offthread');

const OPS_MAX = 2 * 1024 * 1024;
// Generated foreign keys copy names into every child, so a small list can grow a model far beyond its own size.
const GROWTH_MAX = 8 * 1024 * 1024;
const DEPTH_MAX = 64;
const NOT_JSON = 'Proposal is not JSON';
const jsonBytes = value => Buffer.byteLength(JSON.stringify(value));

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

function requireLogical({ namespace, baseModel }) {
  if (namespace !== 'logical' || isMounted(baseModel)) throw new Error('Proposals require the logical model.');
}

// The caller supplies rootOf(M), aliasMap, sentText, scope and switches from its trusted preview.
// Pass the provider's text, or ops already parsed. signal stops the worker.
async function propose(job, signal) {
  requireLogical(job); // mount identity would be lost crossing the thread boundary
  return offThread('ai-worker.js', job, { ms: 10_000, mb: 512, signal });
}

if (isMainThread) module.exports = { propose, NOT_JSON };
else {
  try {
    requireLogical(workerData);
    const { baseModel, text, aliasMap } = workerData;
    const ops = text === undefined ? workerData.ops : parseOps(text);
    if (Array.isArray(ops) && jsonBytes(ops) > OPS_MAX) throw new Error('Proposal JSON exceeds 2 MB.');
    const { record, finish } = require('./ai-invariant').invariant(workerData);
    const candidate = require('./ai-proposal').applyOps({ model: baseModel, ops, aliases: aliasMap, uid, record });
    // Match commit()'s logical normalization before proving it stayed within the allow-list.
    const pending = syncFks(candidate);
    const open = new Set(syncFks(structuredClone(baseModel)).map(p => `${p.rel}:${p.key}`)); // gaps the user already had
    const unresolved = pending.find(p => !open.has(`${p.rel}:${p.key}`));
    if (unresolved) throw new Error(`Proposal cannot resolve recursive foreign key at /r/${unresolved.rel}`);
    syncConcepts(candidate); syncPhysical(candidate);
    if (jsonBytes(candidate) > jsonBytes(baseModel) + GROWTH_MAX) throw new Error('Proposal grows the model too much.');
    parentPort.postMessage({ ok: true, reply: finish(candidate) });
  } catch (e) { parentPort.postMessage({ ok: false, error: e instanceof SyntaxError ? NOT_JSON : String(e?.message || e) }); }
}
