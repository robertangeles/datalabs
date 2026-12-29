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
const UNSELECTED = 'Proposal includes an unselected recommendation';

// shortcut: validate explicit leading recommendation label selections; named subsets still use conversational context.
function selectedItems(question = '') {
  const list = /^\s*(?:(?:can|could|would|will) you\s+)?(?:please[, ]+)?(?:apply|implement|build)\s+(?:only\s+)?(C?\d+(?:\s*(?:[-–—,&]|\band\b|\bto\b)\s*C?\d+)*)\b/i.exec(question)?.[1];
  if (!list) return;
  const ranges = [...list.matchAll(/C?(\d+)(?:\s*(?:[-–—]|\bto\b)\s*C?(\d+))?/gi)].map(([, a, b]) => [Number(a), Number(b ?? a)]);
  return item => {
    const n = typeof item === 'string' && /^C[1-9]\d{0,5}$/i.test(item) && Number(item.slice(1));
    return n > 0 && ranges.some(([a, b]) => n >= a && n <= b);
  };
}

// shortcut: check numbered descriptions and renames against a named catalog target in the advice.
function checkSelection(ops, selected, { latestAdvice = '', baseModel, aliasMap }, omitted) {
  const items = new Map([...latestAdvice.replace(/([.!?])[\t ]+(?=\**C\d+\b)/gi, '$1\n')
    .matchAll(/^[\t ]*(?:[-+*]|\d+\.)?[\t ]*\**(C\d+)\b\**[.:)\t ]+([^\r\n]+)/gim)]
    .map(([, item, source]) => [item.toUpperCase(), source]));
  const entities = new Map(baseModel.e.map(e => [e.id, e])), columns = new Map(), counts = new Map();
  for (const e of baseModel.e) for (const a of e.a) {
    columns.set(a.id, { a, e });
    const name = a.n.toLowerCase(); counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return ops.filter(op => {
    if (!selected(op?.item)) throw new Error(UNSELECTED);
    const source = items.get(op.item.toUpperCase())?.replace(/`/g, '');
    const id = aliasMap.get(op.a ?? op.e), column = columns.get(id);
    const name = op.a ? column?.a.n : entities.get(id)?.n;
    const target = op.a && name && counts.get(name.toLowerCase()) > 1 ? `${column.e.n}.${name}` : name;
    const verb = /^set(?:Entity|Attr)Desc$/.test(op.op) ? /\b(?:describe|description|define|definition|document)\b/i
      : /^rename(?:Entity|Attr)$/.test(op.op) ? /\b(?:rename|name)\b/i : null;
    const structural = /^add/.test(op.op) ? /\b(?:add|build|create|introduce|link)\b/i : /^del/.test(op.op) ? /\b(?:drop|delete|remove)\b/i : null;
    if (!verb && source && structural?.test(source)) {
      omitted.add(`${op.item.toUpperCase()}: name the structural change directly to review it.`);
      return false;
    }
    if (!source || !target || !verb?.test(source) || !new RegExp(`(?<![\\p{L}\\p{N}_])${RegExp.escape(target)}(?![\\p{L}\\p{N}_])`, 'iu').test(source)) throw new Error(UNSELECTED);
    delete op.item;
    return true;
  });
}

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

// Only cite an explicit child-to-parent rule. Unknown wording stays uncited.
function linkRule(s, wholeClause = false) {
  const m = /\b(\w+)\s+(must (?:reference|belong to|have)|(?:belongs to|references) exactly one|requires?|(?:may|can) (?:have no|reference zero or one)|may be saved with no)\s+(?:exactly one |one |a |an )?(\w+)/i.exec(s);
  if (!m) return;
  const [, child, verb, parent] = m;
  if (wholeClause && (!/^(?:an? |each |every |the )?$/i.test(s.slice(0, m.index)) ||
      !/^(?: assigned| via \w+| through an? (?:optional |required )?\w+ foreign key)?$/i.test(s.slice(m.index + m[0].length)))) return;
  const subject = /saved with no$/i.test(verb) ? child.replace(/s$/, '') : child;
  return { child: subject, parent, optional: /(?: no|zero or one)$/i.test(verb), pair: `${subject} ${parent}`.toLowerCase() };
}

function supportsLink(reason, passage, links) {
  const rule = linkRule(passage);
  if (!rule) return false;
  const optional = /\b(?:optional|(?<!not )nullable|unassigned|may have no|can have no)\b/i.test(reason);
  const required = /\b(?:mandatory|required|exactly one|not null|must reference|requires?)\b/i.test(reason);
  if (optional && !rule.optional || required && rule.optional) return false;
  const many = /\b(?:1:N|one-to-many)\b/i.test(reason);
  if (many && !/\b(?:many|1:N)\b/i.test(passage)) return false;
  if (/\b(?:1:1|one-to-one)\b/i.test(reason) && !/\b(?:1:1|one-to-one)\b/i.test(passage)) return false;
  const names = [rule.child, rule.parent].map(n => n.toLowerCase());
  const words = new Set(reason.toLowerCase().match(/\w+/g));
  if (links.length) {
    const matches = links.filter(({ child, parent }) => words.has(child) && words.has(parent));
    const candidates = matches.length ? matches : links;
    if (candidates.length !== 1) return false;
    const [link] = candidates;
    if (link.child !== names[0] || link.parent !== names[1]) return false;
    // A user can override assignment without changing how many children a parent has.
    return many && !optional && !required ? link.card === '1:N' : link.optional === rule.optional;
  }
  return names.every(n => words.has(n)) || /\bR\d+\b/i.test(reason) || /^(?:Your decision: |Required relationship$|Optional relationship$)/i.test(reason);
}

// Resolve sources from the approved document, never from a model-generated quotation.
function explain(ops, documentLines) {
  const header = ops.shift();
  if (Object.keys(header).some(key => !['why', 'gaps', 'question'].includes(key)) || jsonBytes(header) > 32768) throw new Error(NOT_JSON);
  // A document cannot resolve its own conflict on the user's behalf.
  if (workerData.firstSpec) {
    const required = new Map(), optional = new Map();
    documentLines.forEach(s => {
      const rule = linkRule(s);
      if (rule) (rule.optional ? optional : required).set(rule.pair, s);
    });
    const pair = [...required.keys()].find(k => optional.has(k));
    if (pair || /\byour decision\s*:/i.test(JSON.stringify(header))) {
      header.why = pair ? [{ source: required.get(pair), reason: 'Required relationship' }, { source: optional.get(pair), reason: 'Optional relationship' }]
        : header.why.map(({ source }) => ({ source, reason: 'Needs confirmation' }));
      header.gaps = [];
      header.question = pair ? 'Should this relationship be required or optional?' : 'Which rule should I use?';
    }
  }
  // Keep conflict checks and line numbers intact. Only the latest explicit
  // status after a requirement changes whether it can support a citation.
  const lines = documentLines.slice(), status = new Map();
  for (let i = lines.length - 1; i >= 0; i--) {
    const text = lines[i].trim().replace(/^[-*+]\s+/, '');
    const id = /^(R\d+)\b/i.exec(text)?.[1].toUpperCase();
    if (status.get(id) === 'withdrawn') { lines[i] = ''; continue; }
    const change = /^(?:R\d+[.:)-]?\s+)?(R\d+)\s+(?:is|has\s+been)\s+(withdrawn|reaffirmed)[.!]?$/i.exec(text);
    if (!change) continue;
    const target = change[1].toUpperCase();
    if (!status.has(target)) status.set(target, change[2].toLowerCase());
  }
  const { why, gaps = [], question } = header;
  if (!Array.isArray(why) || !Array.isArray(gaps) || why.length + gaps.length > 500 || !(why.length || gaps.length || question)) throw new Error(NOT_JSON);
  const editRequest = /(?:^\s*is it possible to\s+|[?!.;]\s*(?:(?:can|could|would) you\s+)?)(?:please\s+)?(?:add|create|remove|rename|change|set|make(?!\s+(?:sure\s+(?:that\s+)?)?(?:no|nothing)\b))\b/i;
  const yesNo = /^\s*(?:is|does)\b/i.test(workerData.question) && !editRequest.test(workerData.question);
  const readOnly = yesNo || /^\s*(?:why|explain|what|how|which)\b/i.test(workerData.question);
  if (question || readOnly) ops.length = 0;
  const used = new Set();
  const names = new Map(workerData.baseModel.e.map(e => [e.id, e.n.toLowerCase()]));
  for (const o of ops) if (o?.op === 'addEntity' && typeof o.n === 'string') names.set(o.ref, o.n.toLowerCase());
  const name = id => names.get(workerData.aliasMap.get(id) ?? id);
  const links = question && !yesNo ? [] : [...workerData.baseModel.r, ...ops.filter(o => o?.op === 'addRel')]
    .map(r => ({ id: r.id, child: name(r.c), parent: name(r.p), optional: !!r.opt, card: r.card ?? '1:N' }));
  // A clarification can override the required parent while leaving the many side intact.
  const choice = /^\s*choose (R\d+)\b/i.exec(workerData.question)?.[1].toUpperCase() ?? workerData.chosenRule;
  const selected = choice && lines.filter(s => /^\s*(?:[-*+]\s+)?(R\d+)\b/i.exec(s)?.[1].toUpperCase() === choice);
  const chosen = selected?.length === 1 && linkRule(selected[0]);
  function manyRules(parent, child) {
    const plural = /[bcdfghjklmnpqrstvwxyz]y$/i.test(child) ? child.slice(0, -1) + 'ies' : child + 's';
    // We quote the entire line. Only accept a complete count and known companion
    // clauses; an arbitrary prefix or suffix can withdraw or qualify the claim.
    const subject = '^(?:an? |each |every |the )?';
    const count = new RegExp(`${subject}${RegExp.escape(parent)}\\s+(?:may|can) (?:have|be used on) (?:zero or )?many (?:${RegExp.escape(child)}|${RegExp.escape(plural)})$`, 'i');
    const pair = `${child} ${parent}`.toLowerCase();
    return lines.filter(s => {
      const clauses = s.replace(/^\s*(?:[-*+]\s+)?(?:R\d+\b[.:)-]?)?/i, '').trim().replace(/[.;!]$/, '').split(/[.;]/).map(c => c.trim());
      return clauses.some(c => count.test(c)) && clauses.every(c => count.test(c) ||
        /^No assignment history is needed$/i.test(c) || linkRule(c, true)?.pair === pair);
    });
  }
  const many = chosen && manyRules(chosen.parent, chosen.child);
  // Read-only answers describe saved links, not a provider's guess at the user's choice.
  const rules = lines.map(s => linkRule(s));
  const visible = new Set(workerData.aliasMap.values());
  const saved = ops.length ? [] : links.filter(l => visible.has(l.id));
  const decisions = new Set();
  const aboutLink = /\b(?:relationship|link|foreign key|FK|bridge|assignment table)\b/i.test(workerData.question);
  if (!yesNo && saved.length === 1 && aboutLink) decisions.add(saved[0]);
  const noRelationship = (readOnly || /\?\s*$/.test(workerData.question)) && !ops.length && !question && !links.length;
  // With nothing to explain, use passages only for the entire answer. An uncited
  // follow-up can assert a saved assignment without naming a relationship at all.
  const linkText = /\b(?:FK|foreign key|relationships?|links?|parent|1:N|one-to-many|optionality|cardinality|assignment table|unassigned|bridge)\b/i;
  const documentOnly = noRelationship && (aboutLink || chosen || (!names.size && rules.some(Boolean)) ||
    [...why, ...gaps].some(({ reason, source }) => rules[lines.indexOf(source)] || linkRule(reason) || linkText.test(reason)));
  const fkNames = new Map(workerData.baseModel.e.flatMap(e => e.a.filter(a => a.fk).map(a => [a.fk.rel, a.n.toLowerCase()])));
  const asks = (n, text = workerData.question) => n && new RegExp(`\\b${RegExp.escape(n)}\\b`, 'i').test(text);
  if (readOnly) for (const l of saved) {
    if (asks(l.child) && (asks(fkNames.get(l.id)) || yesNo && asks(l.parent))) decisions.add(l);
  }
  function relationship({ source, reason }) {
    if (!saved.length) return [];
    const text = reason.toLowerCase();
    const words = new Set(text.match(/\w+/g));
    const mentions = n => words.has(n) || words.has(n + 's');
    // Naming both ends identifies a pair, not the subject of the answer.
    const mentionsLink = linkText.test(reason);
    const modality = saved.filter(l => mentions(l.parent) &&
      new RegExp(`\\b${RegExp.escape(l.parent)}s?\\s+(?:is|are) (?:not )?(?:compulsory|mandatory|required|optional)\\b`).test(text));
    if (modality.length) return modality;
    const minimum = /\b(?:references?|belongs? to|(?:is|are|be) assigned|without|requires?|needs?|must have|mandatory|optional|nullable|null|blank|omit(?:s|ted)?|exactly one|zero or one|many)\b/i.test(reason);
    const fk = saved.filter(l => words.has(fkNames.get(l.id)));
    const named = saved.filter(l => mentions(l.parent) && mentions(l.child));
    if (named.length && /\b(?:assume[ds]?|assumption)\b/i.test(reason)) return named;
    if (!mentionsLink && !minimum && !fk.length) {
      // Count parents ("one Kiln"), not instances of the child ("describes one Firing").
      return named.filter(l => new RegExp(`\\b(?:one|single|no|zero|0|1|(?:has|have|lacks?)(?: (?:an?|the|its))?)\\s+${RegExp.escape(l.parent)}s?\\b`).test(text));
    }
    if (named.length) return named;
    if (typeof source === 'string' && source.trim().length >= 8) {
      const pairs = new Set(rules.flatMap((r, i) => r && lines[i].includes(source) ? [r.pair] : []));
      const matches = saved.filter(l => pairs.has(`${l.child} ${l.parent}`));
      if (matches.length) return matches;
    }
    if (typeof source === 'string' && /primary key/i.test(source) && !/\b(?:FK|foreign key)\b/i.test(reason)) return [];
    if (fk.length) return fk;
    if (!source && decisions.size === 1 && /^(?:it|this|that|they)\b/i.test(reason.trim())) return [...decisions];
    if (saved.length === 1 && mentionsLink) return saved;
    return [];
  }
  const decisionSource = reason => {
    const line = lines.indexOf(selected[0]) + 1;
    used.add(line);
    if (many.length !== 1 || many[0] === selected[0]) return { line, reason };
    const manyLine = lines.indexOf(many[0]) + 1;
    used.add(manyLine);
    return { line, manyLine, reason };
  };
  function sourceLine(source) {
    if (typeof source !== 'string' || !source.trim()) return 0;
    const matches = lines.flatMap((s, i) => s.includes(source) ? [i + 1] : []);
    return matches.length === 1 && (source.trim().length >= 8 || source === lines[matches[0] - 1]) ? matches[0] : 0;
  }
  function documentPassage(line) {
    if (!line || used.has(line)) return null;
    used.add(line);
    const rule = rules[line - 1];
    if (!rule) return { line, reason: 'Document context' };
    return { line, reason: rule.optional ? 'Optional relationship in the document' : 'Required relationship in the document' };
  }
  const cite = ({ source, reason }) => {
    if (typeof reason !== 'string' || !reason.trim() || reason.length > 2000) throw new Error(NOT_JSON);
    // Only the user's question can select a saved relationship for a yes/no answer.
    if (yesNo) return null;
    if (documentOnly) return documentPassage(sourceLine(source));
    const subjects = relationship({ source, reason });
    if (subjects.length) {
      for (const link of subjects) decisions.add(link);
      return null;
    }
    // Catalog aliases (R1) and guessed line numbers can contradict even an exact quote.
    const prefix = /^your decision:/i.test(reason) ? 'Your decision: ' : '';
    const hidden = prefix + 'Reason hidden: its source did not match the document.';
    const unsupported = { line: 0, reason: /\b(?:R|lines?\s*)\d+\b|\[uncited\]/i.test(reason) ? hidden : reason, unverified: true };
    const ids = reason.match(/\bR\d+\b/gi) || [];
    if (/\blines?\s*\d+\b|\[uncited\]/i.test(reason)) return unsupported;
    if (prefix && !ids.length && chosen?.optional && many.length === 1 && /\b(?:1:N|one-to-many)\b/i.test(reason)
        && /\b(?:optional|nullable|unassigned)\b/i.test(reason) && !/\b(?:required|mandatory|not null)\b/i.test(reason)
        && links.some(l => l.optional && l.card === '1:N' && `${l.child} ${l.parent}` === chosen.pair)
        && chosen.pair.split(' ').every(n => reason.toLowerCase().split(/\W+/).includes(n))) {
      return decisionSource(reason);
    }
    if (source === '' && !ids.length) return { line: 0, reason };
    const line = sourceLine(source);
    if (!line) return unsupported;
    const passage = lines[line - 1], requirement = /^\s*(?:[-*+]\s+)?(R\d+)\b/i.exec(passage)?.[1];
    if (ids.some(id => id.toUpperCase() !== requirement?.toUpperCase())) return unsupported;
    if (rules[line - 1] && /\bhistory\b/i.test(reason) && !/\b(?:history|reassignment|effective dates?)\b/i.test(passage)) return unsupported;
    if (/\b(?:FK|foreign key|relationship|link|assignment table|exactly one|1:[1N]|one-to-(?:one|many))\b/i.test(reason) && !supportsLink(reason, passage, links)) return unsupported;
    if (/\bunique(?:ness)?\b/i.test(reason) && !/\b(?:unique(?:ness)?|distinct|duplicates?)\b/i.test(passage)) return unsupported;
    if (/\bcheck\b/i.test(reason) && !/\b(?:check|positive|negative|between|greater|less|minimum|maximum)\b|[<>]/i.test(passage)) return unsupported;
    used.add(line);
    return { line, reason };
  };
  const passage = documentOnly && chosen && documentPassage(lines.indexOf(selected[0]) + 1);
  const trace = { why: [passage, ...why.map(cite)].filter(Boolean), gaps: gaps.map(cite).filter(Boolean), question };
  if (documentOnly) trace.noRelationship = true;
  else {
    if (trace.why.length < why.length) trace.replacedWhy = true;
    if (trace.gaps.length < gaps.length) trace.replacedGaps = true;
  }
  // A provider can bundle a requested field or history gap with a wrong FK.
  // Recover only facts supported independently of the discarded prose.
  if (readOnly && decisions.size === 1) {
    const [link] = decisions;
    const child = workerData.baseModel.e.find(e => e.a.some(a => a.fk?.rel === link.id));
    const asked = workerData.question;
    if (child && /\bhistory\b/i.test(asked) && /\b(?:re)?assign(?:ment|ed)\b/i.test(asked)
        && !trace.gaps.some(g => /\bhistory\b/i.test(g.reason))) {
      trace.gaps.push({ line: 0, reason: `The foreign key on ${child.n} records the current assignment, not its reassignment history.` });
    }
    for (const a of child?.a ?? []) {
      if (a.pk || a.fk || !/^\w+$/.test(a.n)) continue;
      const field = `\\b${RegExp.escape(a.n)}\\b`;
      const owner = RegExp.escape(child.n);
      if (!new RegExp(`${field} (?:on|in) ${owner}\\b`, 'i').test(asked)) continue;
      const declaration = new RegExp(`^(?:[-*+]\\s+)?(?:R\\d+[.:]\\s+)?${owner} has (?!.*\\b(?:no|not|without)\\b)[^.;!?]*?${field}`, 'i');
      const matches = lines.flatMap((s, i) => declaration.test(s.trim()) ? [i + 1] : []);
      if (matches.length !== 1 || trace.why.some(w => w.line === matches[0] && new RegExp(field, 'i').test(w.reason))) continue;
      used.add(matches[0]);
      trace.why.push({ line: matches[0], reason: `The document lists ${a.n} on ${child.n}, so each ${child.n} can record its own value.` });
    }
  }
  function ground(model, rows = []) {
    const { ent, type, relFkPairs, relCard } = require('./model');
    const added = new Map(rows.map(row => [row.after.id, row]));
    const unique = matches => matches.length === 1 ? matches[0] + 1 : 0;
    const entry = (line, reason) => line ? { line, reason } : { line, reason, unverified: true };
    const status = required => required ? 'required' : 'optional';
    const fields = [], relationships = [];
    const typeQuestions = readOnly ? workerData.question.split(/[?!]/).filter(s => yesNo || /\b(?:width|length|type|varchar|char|fixed|variable|primary key)\b/i.test(s)) : [];
    for (const e of model.e) {
      const attrs = e.a.filter(a => !a.fk && (added.has(a.id) || visible.has(a.id) && typeQuestions.some(s => asks(a.n, s) || a.pk && asks(e.n, s) && /primary key/i.test(s))));
      if (!attrs.length) continue;
      const declaration = new RegExp(`^(?:[-*+]\\s+)?(?:R\\d+[.:]\\s+)?(?:(?:each|a|an|every) )?${RegExp.escape(e.n)} has (?!.*\\b(?:no|not|without)\\b)`, 'i');
      const declarations = lines.map(s => declaration.test(s.trim()) ? s.trim().replace(declaration, '').split(/[.;!?]/)[0] : '');
      const sourceFor = pattern => unique(declarations.flatMap((s, i) => pattern.test(s) ? [i] : []));
      const facts = new Map();
      for (const a of attrs) {
        const t = type(model, a), size = /^(VAR)?CHAR\s*\((\d+)\)$/i.exec(t);
        const width = size ? ` · ${size[1] ? 'Variable length, up to' : 'Fixed length,'} ${size[2]} characters` : '';
        const detail = `${t}${a.pk ? ' · primary key' : ''} · ${status(a.pk || a.nn)}`;
        if (added.has(a.id)) added.get(a.id).summary = detail;
        // A matching sibling on the same line cannot vouch for this column.
        const role = a.pk ? 'primary key' : status(a.nn);
        const field = new RegExp(`\\b${role}\\s+${RegExp.escape(a.n)}\\s+${RegExp.escape(t)}(?=\\s*(?:[.,;]|and\\b|$))`, 'i');
        const line = sourceFor(field);
        if (!line) {
          const listed = sourceFor(new RegExp(`^(?:an? )?${RegExp.escape(a.n)}$`, 'i'));
          if (listed) fields.push(entry(listed, `${e.n}.${a.n}`));
        }
        if (!facts.has(line)) facts.set(line, []);
        facts.get(line).push(`${e.n}.${a.n}: ${detail}${width}`);
      }
      for (const [line, group] of facts) fields.push(entry(line, group.join('\n')));
    }
    for (const r of model.r) {
      if (!added.has(r.id) && !saved.some(l => l.id === r.id && decisions.has(l))) continue;
      const p = ent(model, r.p), c = ent(model, r.c), parent = p.n, child = c.n;
      const pair = `${child} ${parent}`.toLowerCase();
      if (r.card === 'N:M') { relationships.push(entry(0, `${parent} ↔ ${child}: many to many`)); continue; }
      const minimum = `${r.opt ? 'zero or one' : 'exactly one'} ${parent} per ${child}`;
      const count = { zm: `Each ${parent} can have many ${child} records.`, zo: `At most one ${child} per ${parent}.`,
        om: `Each ${parent} has at least one ${child} record.`, n: `Exactly ${r.cn} per ${parent}.` }[relCard(r)];
      const detail = [`${parent} → ${child}: ${minimum}`], pairs = [], columns = [];
      for (const { key, col } of relFkPairs(model, r)) {
        const a = p.a.find(x => x.id === key), b = c.a.find(x => x.id === col);
        const target = `${parent}.${a.n}`, fk = `${child}.${b.n}`, t = type(model, b);
        const role = status(!r.opt || b.pk || b.nn) + (b.pk ? ` · part of ${child}'s key` : '');
        detail.push(`Parent key: ${target} · ${type(model, a)}`, `Child foreign key: ${fk} · ${t} · ${role}`);
        pairs.push(`${target} → ${fk}`);
        columns.push(fk);
        if (added.has(col)) added.get(col).summary = `${t} · foreign key to ${target} · ${role}`;
      }
      if (added.has(r.id)) added.get(r.id).summary = [minimum, count, ...pairs].join('\n');
      if (pairs.length) detail.push(r.opt ? `A nullable foreign key lets ${columns.join(' and ')} stay empty without a separate assignment table.`
        : 'A required foreign key records the assignment without a separate assignment table.');
      const matches = rules.flatMap((rule, i) => rule?.pair === pair && rule.optional === !!r.opt ? [i] : []);
      const decision = chosen?.pair === pair && chosen.optional === !!r.opt;
      const line = decision ? lines.indexOf(selected[0]) + 1 : unique(matches);
      const supporting = relCard(r) === 'zm' ? manyRules(parent, child) : [];
      const manyLine = supporting.length === 1 ? lines.indexOf(supporting[0]) + 1 : 0;
      // The child-to-parent rule alone says nothing about the reverse count.
      if (manyLine && line) detail.splice(1, 0, count);
      const fact = entry(line, (decision ? 'Your decision: ' : '') + detail.join('\n'));
      if (manyLine && line && manyLine !== line) {
        fact.manyLine = manyLine;
        const other = rules[manyLine - 1];
        if (decision && other?.pair === pair && other.optional !== chosen.optional) {
          fact.reason += '\nOnly the one-to-many part of the other rule still applies.';
        }
      }
      relationships.push(fact);
      if (!manyLine || !line) relationships.push(entry(manyLine, count));
    }
    if (rows.length) trace.why = [...fields, ...relationships, ...trace.why.filter(w => /^Your decision:|^Reason hidden:/.test(w.reason) && !relationships.length)];
    else if (readOnly) {
      trace.followUp = true;
      const other = trace.why.filter(w => !/\b(?:parent|child|primary key|width|length|type|varchar|char|fixed|variable)\b/i.test(w.reason));
      if (yesNo) {
        trace.why = [...relationships, ...fields];
        trace.gaps = [];
        delete trace.question;
        delete trace.noRelationship;
        if (!trace.why.length) {
          const prompt = workerData.question.split('?')[0].trim();
          const target = /^does (?:an? |the )?\w+ (?:require|need|reference|have) (?:an? |the )?(\w+)$/i.exec(prompt)?.[1]
            ?? /^is (?:an? |the )?(\w+) (?:required|optional|missing)(?: for (?:an? |the )?\w+)?$/i.exec(prompt)?.[1];
          const named = target && /^[A-Z][a-z_]+$/.test(target) && !/^(Relationship|Key|Parent|Child|Table|Column|Field|Value|Link)s?$/.test(target);
          const lower = target?.toLowerCase(), candidates = [lower, lower?.replace(/s$/, '')];
          const missing = named && model.e.every(e => [e, ...e.a].every(x =>
            visible.has(x.id) && !candidates.includes(x.n.toLowerCase())));
          trace.why.push({ line: 0, reason: missing ? `There is no ${target} in this model.` : 'I can’t tell from this model.' });
        }
      } else if (relationships.length || fields.length) trace.why = [...relationships, ...fields, ...other];
    }
    used.clear();
    for (const w of [...trace.why, ...trace.gaps]) { used.add(w.line); used.add(w.manyLine); }
    trace.missing = documentLines.flatMap((s, i) => s.trim() && !/^\s*#{1,6}\s/.test(s) && !used.has(i + 1) ? [i + 1] : []);
  }
  if (question && typeof question !== 'string') throw new Error(NOT_JSON);
  if (ops.some(o => !['addEntity', 'addAttr', 'addRel', 'setAttrType', 'setAttrNull'].includes(o.op) || 'd' in o)) throw new Error(NOT_JSON);
  if (ops.length) return { trace, ground };
  ground(workerData.baseModel);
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

if (isMainThread) module.exports = { propose, NOT_JSON, KEY_LOST, KEPT, FK_RENAME, NO_KEY, NO_COLUMNS, REVERSED, UNSELECTED };
else {
  try {
    requireLogical(workerData);
    const { baseModel, text, aliasMap, proposalEnvelope } = workerData;
    const parsed = text === undefined ? workerData.ops : parseOps(proposalEnvelope ? text : unfence(text));
    if (proposalEnvelope && (!Array.isArray(parsed?.operations) || Object.keys(parsed).length !== 1)) throw new Error(NOT_JSON);
    let ops = proposalEnvelope ? parsed.operations : parsed;
    if (Array.isArray(ops) && jsonBytes(ops) > OPS_MAX) throw new Error('Proposal JSON exceeds 2 MB.');
    const guidance = workerData.lines && explain(ops, workerData.lines);
    if (guidance && !ops.length) { parentPort.postMessage({ ok: true, reply: guidance }); return; }
    const first = workerData.allowNotes && text !== undefined && Array.isArray(ops) ? ops[0] : undefined;
    const note = key => first && Object.keys(first).length === 1 && typeof first[key] === 'string'
      && first[key].trim() && first[key].length <= 1000 ? first[key].trim() : undefined;
    const clarify = ops?.length === 1 ? note('clarify') : undefined;
    let omitted = note('omitted');
    if (clarify || omitted && ops.length === 1) {
      parentPort.postMessage({ ok: true, reply: { ...(clarify ? { clarify } : { omitted }) } });
      return;
    }
    if (omitted) ops.shift();
    const selected = workerData.allowNotes && selectedItems(workerData.question);
    if (selected && Array.isArray(ops)) {
      if (ops.length > 500) throw new Error('Expected a list of at most 500 proposal operations');
      const notes = new Set(omitted ? [omitted] : []);
      ops = checkSelection(ops, selected, workerData, notes);
      omitted = [...notes].join(' ');
      if (omitted && !ops.length) { parentPort.postMessage({ ok: true, reply: { omitted } }); return; }
    }
    // A vague apply is not permission to build or remove a competing design.
    if (workerData.alternatives && Array.isArray(ops) && ops.some(op => /^(?:add|del)/.test(op?.op))) {
      parentPort.postMessage({ ok: true, reply: { clarify: 'Which alternative should I use? Name the option or the specific edits you want to apply.' } });
      return;
    }
    const { record, finish } = require('./ai-invariant').invariant(workerData);
    const candidate = require('./ai-proposal').applyOps({ model: baseModel, ops, aliases: aliasMap, uid, record, preservePhysical: workerData.allowNotes });
    // Match commit()'s logical normalization before proving it stayed within the allow-list.
    const pending = syncFks(candidate);
    const synced = structuredClone(baseModel), open = new Set(syncFks(synced).map(p => `${p.rel}:${p.key}`)); // gaps the user already had
    const unresolved = pending.find(p => !open.has(`${p.rel}:${p.key}`));
    if (unresolved) throw new Error(`Proposal cannot resolve recursive foreign key at /r/${unresolved.rel}`);
    syncConcepts(candidate); syncPhysical(candidate);
    if (jsonBytes(candidate) > jsonBytes(baseModel) + GROWTH_MAX) throw new Error('Proposal grows the model too much.');
    const reply = finish(candidate);
    refuseDamage(synced, candidate, { ...workerData, ops });
    if (guidance) {
      guidance.ground(candidate, reply.groups.find(g => g.label === 'Additions').rows);
      reply.trace = guidance.trace;
    }
    parentPort.postMessage({ ok: true, reply: { ...reply, ...(omitted && { omitted }) } });
  } catch (e) { parentPort.postMessage({ ok: false, error: e instanceof SyntaxError ? NOT_JSON : String(e?.message || e) }); }
}
