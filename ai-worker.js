// Internal only: success returns a validated candidate and its exact review diff.
const { isMainThread, parentPort, workerData } = require('worker_threads');
const { isMounted, uid, syncFks, syncConcepts, syncPhysical, typeSrc, tableNameFor, colNameFor } = require('./model');
const { offThread } = require('./offthread');
const { LOGICAL_LIST, ALIAS } = require('./typemap');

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
const BUILD_CONFLICT = 'A selected table is also excluded';
const MISSING_FIELD = 'Proposal lacks a listed field';
const RENAME_CHOICE = 'Ambiguous rename';
const TEXT_CHOICE = 'Clarify replacement text nullability';
const TEXT_MISMATCH = 'Proposal contradicts the requested text nullability';

// shortcut: a numbered command can follow a short, unquoted declarative preamble.
function selectedItems(question = '') {
  question = question.replace(/^(?:[^.!?"“”`\r\n]+\.\s+){1,3}?(?=(?:apply|implement|build)\s+(?:only\s+)?C\d+\b)/i, '');
  const list = /^\s*(?:change of plan\s*[:.!]\s*(?:[^\s.!?][^.!?\r\n]*[.!]\s+)*?)?(?:(?:can|could|would|will) you\s+)?(?:please[, ]+)?(?:apply|implement|build)\s+(?:only\s+)?(C?\d+(?:\s*(?:[-–—,&]|\band\b|\bto\b)\s*C?\d+)*)\b/i.exec(question)?.[1];
  if (!list) return;
  const ranges = [...list.matchAll(/C?(\d+)(?:\s*(?:[-–—]|\bto\b)\s*C?(\d+))?/gi)].map(([, a, b]) => [Number(a), Number(b ?? a)]);
  return item => {
    const n = typeof item === 'string' && /^C[1-9]\d{0,5}$/i.test(item) && Number(item.slice(1));
    return n > 0 && ranges.some(([a, b]) => n >= a && n <= b);
  };
}

const named = name => `(?<![\\p{L}\\p{N}_])${RegExp.escape(name)}(?![\\p{L}\\p{N}_])`;
const numberedBuild = (model, question) => !model.e.length && !model.r.length && selectedItems(question);
const quotedName = /^["“`]([^"”`]+)["”`]/;
const renameHeading = /\b(?:rename|logical name)\b/i;
const logicalName = /^(\*{1,3}|_{1,3})?(?:(?:proposed|suggested) )?logical name(?:\1\s*:|\s*:\1|\1\s+(?=["“`]))\s*/i;
const choiceLabel = /^(\*{1,3}|_{1,3})?(?:alternat(?:ive|e) (?:logical )?name|(?:option|choice)\s+[\p{L}\p{N}]+|[\p{L}\p{N}]+\s+(?:option|choice))(?:\1\s*[:–—]|\s*[:–—]\1)\s*/iu;
const inlineLogicalName = new RegExp(`(?:^|\\s)${logicalName.source.slice(1)}`, 'i');
const renameTo = /^(?:logical )?rename\s+(.+?)\s+to\s+/i;
const renameAction = /^(?:logical )?rename\s+(?:[^\n]+?\s+)?to\s+/i;
const unbullet = line => line.trim().replace(/^[-+*]\s+/, '');
const nameValue = /^(?:["“`]([^"”`]+)["”`]|(\*\*?|__?)([^*_\r\n]+)\2)/;
const markedName = match => match?.[1] ?? match?.[3];
const emphasis = '(?:\\*{1,3}|_{1,3})?';
const connector = new RegExp(`${emphasis}(?:and${emphasis}\\s*/\\s*${emphasis}or|or|alternatively|alternative\\s*:|choose\\s+(?:one|between)|and(?=${emphasis}\\s+["“\u0060*_]))${emphasis}(?![\\p{L}\\p{N}_])\\s*|/\\s*`, 'iu');
const directChoice = new RegExp(`^(?:${connector.source})`, 'iu');
const embeddedChoice = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${connector.source})`, 'iu');
const annotation = /^\(([^()]*)\)|^\[([^[\]]*)\]/;
const exampleName = /^[\p{L}\p{N}_][\p{L}\p{M}\p{N}_ -]{0,119}$/u;

// Only a marked name is safe to show as an example, not a clause such as “keep the current name”.
const secondName = text => markedName(nameValue.exec(text.trimStart())) ?? '';

// An unmarked name or annotation can hide a connector; never discard either before checking it.
function readChoice(text, unmarked = false) {
  if (unmarked) {
    const boundary = text.search(/[,;–—([]|$/);
    const inline = embeddedChoice.exec(text.slice(0, boundary));
    if (inline) return secondName(text.slice(inline.index + inline[0].length));
    text = text.slice(boundary);
  }
  let tail = text.trim();
  while (tail) {
    const joiner = directChoice.exec(tail);
    if (joiner) return secondName(tail.slice(joiner[0].length));
    const replacement = /^if\b[^.!?\n]{1,400},\s*(?:then\s+)?use\s+(.+)$/i.exec(tail)?.[1];
    const marked = replacement && nameValue.exec(replacement);
    if (marked && /^\s+instead[.!]?$/i.test(replacement.slice(marked[0].length))) return markedName(marked);
    const note = annotation.exec(tail);
    if (note) {
      const inside = note[1] ?? note[2];
      const inline = embeddedChoice.exec(inside);
      if (inline) {
        const before = inside.slice(0, inline.index).trim();
        const after = inside.slice(inline.index + inline[0].length);
        if (!before || /^recommended$/i.test(before) || /[,;–—-]$/.test(before) || nameValue.test(after)) return secondName(after);
      }
    }
    if (/^[,;]/.test(tail)) {
      const after = tail.slice(1).trimStart();
      if (!directChoice.test(after) && nameValue.test(after)) return secondName(after);
    }
    const separator = note ?? /^[.,;–—-]/.exec(tail);
    if (!separator) return;
    tail = tail.slice(separator[0].length).trimStart();
  }
}
const adviceHeading = /^\s*(?:#{1,6}\s+|[-+*]|\d+[.)])?\s*\**(C\d+)\b\**(?:\s*[.:)–—-]\s*|\s+)(.+)$/i;
const adviceRange = /^\s*C\d+\s*[-–—]\s*C\d+(?:\s+\p{L}|[.!?]?\s*$)/iu;
const adviceBoundary = line => adviceHeading.test(line) || adviceRange.test(line);
const adviceLead = /^(?:(?:Here are (?:(?:my|the|some) )?)?(?:recommendations|suggestions)|Here is what I suggest)[:.]?$/i;
const alternateKey = /\b(?:alternate keys?|unique(?:ness|ly)?)\b/i;
const keyName = '[\\p{L}\\p{N}_]+';
const keyColumn = `${keyName}(?:\\.${keyName})?`;
const existingKey = `(?:the )?(?:(?:current|existing) )?alternate keys?(?: on (${keyColumn}))?`;
const unchangedKey = new RegExp(`^(?:${existingKey} (?:(?:stays?|remains?) (?:unchanged|the same)|(?:is|are) (?:unchanged|preserved|unaffected))|(?:keep|keeping|leave|leaving) ${existingKey} unchanged|do not change ${existingKey})$`, 'iu');
const keyFact = new RegExp(`^(?:(?<subject>${keyColumn}) is (?:already )?(?:an?|the) (?:existing )?alternate key|(?:(?:the )?(?:existing )?alternate key is|(?<table>${keyName}) (?:already )?has (?:an?|the) (?:existing )?alternate key) on (?<column>${keyColumn}))$`, 'iu');
const manualKey = 'In the Entity Editor, add the business identifier on the Attributes tab if needed. Check existing rows for duplicates and resolve them, then use Keys → Add to make it an alternate key.';

// Rationale is not an omitted edit. Hold explicit extra instructions or prerequisites, and verify unchanged keys against the catalog.
function keyClauses(recommendation, model, rename) {
  return recommendation.replace(/[*`]/g, '').replace(/alternate[-‐‑–]key/gi, 'alternate key').replace(/\s+/g, ' ')
    .split(/[.!?](?= |$)|;|,(?= *(?:keeping|leaving|because)\b)/i).map(part => part.trim().replace(/^because /i, '')).filter(clause => {
      const tail = rename && clause.toLowerCase().startsWith(rename.toLowerCase())
        ? clause.slice(rename.length).trimStart() : clause;
      if (!alternateKey.test(tail) && !(rename && (
        /\bonly(?:\s+rename)?\s+(?:if|after|once|when)\b|\bunless\b/i.test(tail) ||
        /^(?:[,–—-]\s*)?(?:and |then |also )?(?:add|create|delete|drop|remove|set|change|rename|requires?|if)\s/i.test(tail)
      ))) return false;
      const unchanged = unchangedKey.exec(clause);
      const fact = unchanged ? { column: unchanged[1] ?? unchanged[2] ?? unchanged[3] } : keyFact.exec(clause)?.groups;
      if (!fact) return true;
      const name = (fact.subject ?? fact.column)?.toLowerCase();
      if (!name) return !model.e.some(e => e.ak?.length);
      const matches = model.e.flatMap(e => {
        const tables = [e.n, tableNameFor(e)].map(table => table.toLowerCase());
        if (fact.table && !tables.includes(fact.table.toLowerCase())) return [];
        return e.a.filter(a => [a.n, colNameFor(a)].some(column => {
          column = column.toLowerCase();
          return name === column || tables.some(table => `${table}.${column}` === name);
        })).map(a => e.ak?.some(key => key.cols.length === 1 && key.cols[0] === a.id));
      });
      return matches.length !== 1 || !matches[0];
    });
}
const followUpAction = '(?:ask about (?:indexes|relationships|descriptions)|(?:draft|write|review) descriptions|(?:explain|review) (?:indexes|relationships))';
const separateFollowUp = new RegExp(`^(?:i can\\s+)?${followUpAction}(?:\\s+or\\s+${followUpAction})*[.!?]?$`, 'i');

// shortcut: only recognize explicit follow-up actions; leave unknown or name-bearing options ambiguous.
function unrelatedChoice(line, lines, index) {
  const cue = /^(\*{1,3}|_{1,3})?(alternatively|or|choose one)\b(?:\1\s*[:,]?|\s*[:,]\1)\s*/i.exec(line);
  if (!cue) return false;
  const rest = line.slice(cue[0].length);
  if (!/^choose one$/i.test(cue[2])) return separateFollowUp.test(rest);
  if (rest && !separateFollowUp.test(rest)) return false;
  let hasAction = !!rest;
  for (let i = index + 1; i < lines.length && !adviceBoundary(lines[i]); i++) {
    if (!lines[i].trim()) continue;
    if (!separateFollowUp.test(unbullet(lines[i]).replace(/^\d+[.)]\s+/, ''))) return false;
    hasAction = true;
  }
  return hasAction;
}

const typeName = new RegExp(`^(${[...LOGICAL_LIST, ...Object.keys(ALIAS)].sort((a, b) => b.length - a.length).map(RegExp.escape).join('|')})\\b(\\s*\\(\\s*\\d+(?:\\s*,\\s*\\d+)?\\s*\\))?`, 'i');

function fieldTypeMatches(afterName, actual) {
  const detail = afterName.trim().replace(/^[:—–-]\s*/, '');
  if (!detail || /^(?:[,.(]|(?:pk|primary key|nn|not null|nullable|uq|ai|identity|fk|references?)\b)/i.test(detail)) return true;
  const expected = typeName.exec(detail), proposed = typeof actual === 'string' && typeName.exec(actual.trim());
  if (!expected || !proposed || proposed[0] !== actual.trim() || /^\s*(?:or\b|\/)/i.test(detail.slice(expected[0].length))) return false;
  const canonical = m => (ALIAS[m[1].toUpperCase()] ?? m[1].toUpperCase()) + (m[2] ?? '').replace(/\s/g, '');
  return canonical(expected) === canonical(proposed);
}

function adviceLines(text) {
  return text.replace(/([.!?])[\t ]+(?=\**C\d+\b)/gi, '$1\n')
    .replace(/^((?:#{1,6}[\t ]+)?\**C\d+\**)[\t ]*:?\s*\r?\n[\t ]*(?=add\s)/gim, '$1: ').split(/\r?\n/);
}

// Only name-bearing expressions inside a recommendation can supply or contest its destination.
function adviceItems(text) {
  const items = new Map();
  let current;
  const lines = adviceLines(text);
  const nextDetail = i => {
    while (++i < lines.length && !lines[i].trim()) { /* skip Markdown paragraph spacing */ }
    return i;
  };
  for (const [i, line] of lines.entries()) {
    // A bare range in prose is not another declaration of its first item.
    if (adviceRange.test(line)) { current = null; continue; }
    const heading = adviceHeading.exec(line);
    if (heading) {
      const label = heading[1].toUpperCase();
      let detail = nextDetail(i);
      if (/^\s*assumption\s*:/i.test(lines[detail] ?? '')) detail = nextDetail(detail);
      const rawTitle = line.trimStart().startsWith('**') ? heading[2].trim().replace(/\*\*$/, '') : heading[2].trim();
      const title = rawTitle.replace(/[*`]/g, '').trim();
      const parts = [rawTitle];
      for (let j = nextDetail(i); j < lines.length && !adviceBoundary(lines[j]); j = nextDetail(j)) {
        const followUp = unbullet(lines[j]);
        if (unrelatedChoice(followUp, lines, j)) {
          if (/^[*_]*choose one\b/i.test(followUp)) break; // The whole remaining list is verified.
          continue;
        }
        parts.push(unbullet(lines[j]));
      }
      const firstDetail = adviceBoundary(lines[detail] ?? '') ? '' : lines[detail]?.trim() ?? '';
      const inlineName = /\b(?:rename|name)\b/i.test(title) ? renameDestination(rawTitle) : undefined;
      let renameValue = inlineName && { value: inlineName.value, part: 0 };
      let { destination, alternative } = inlineName ?? {};
      let conflictingName = inlineName === null, adjacent = detail;
      const listedNames = new Set();
      for (let j = nextDetail(i); !(destination && alternative !== undefined) && j < lines.length && !adviceBoundary(lines[j]); j = nextDetail(j)) {
        const raw = unbullet(lines[j]), following = lines[nextDetail(j)] ?? '';
        const stripped = raw.replace(/^assum(?:ed|ing|ption)\b[^.!?]*[.!]\s+/i, '');
        const line = logicalName.test(stripped) ? stripped : raw;
        const marked = nameValue.exec(line), bare = marked && !markedName(marked).endsWith(':');
        if (logicalName.test(line) || (!destination && j === detail && renameHeading.test(title) && bare)) {
          const value = line.replace(logicalName, ''), candidate = readDestination(value);
          if (!candidate?.destination) conflictingName = true;
          alternative ??= candidate?.alternative;
          if (destination && candidate?.destination !== destination) alternative ??= secondName(value);
          if (!destination && candidate?.destination) renameValue = { value, part: parts.indexOf(raw), before: raw.slice(0, raw.length - line.length) };
          destination ??= candidate?.destination;
          adjacent = nextDetail(j);
        } else {
          const expression = `${line}\n${adviceBoundary(following) ? '' : unbullet(following)}`;
          const label = choiceLabel.exec(line);
          if (label || renameAction.test(line)) {
            listedNames.add(secondName(expression.slice(label?.[0].length ?? 0).trimStart().replace(renameAction, '').replace(logicalName, '')));
          } else if (destination || renameHeading.test(title)) {
            if (destination && unrelatedChoice(line, lines, j)) {
              if (j === adjacent) adjacent = nextDetail(j);
              continue;
            }
            const conditional = /(?:^|[.!?]\s+)if\b[^.!?\n]{1,400},\s*(?:then\s+)?(?:name|call|rename)\s+(?:it|this)(?:\s+to)?\s+(.+)$/i.exec(line)?.[1];
            if (conditional) alternative ??= secondName(conditional);
            alternative ??= readChoice(expression) ?? (destination && j === adjacent && bare &&
              /^\.?$/.test(line.slice(marked[0].length).trim()) ? markedName(marked) : undefined);
          }
        }
      }
      if (destination) alternative ??= [...listedNames].find(name => name !== destination);
      const descriptions = new Set();
      for (let j = detail; lines[j]?.trim() && !adviceHeading.test(lines[j]); j++) {
        const labelled = /^(?:field\s+)?(?:d|description|definition)\s*:\s*/i.exec(unbullet(lines[j]));
        const wording = labelled && quotedName.exec(unbullet(lines[j]).slice(labelled[0].length))?.[1];
        if (wording) descriptions.add(wording);
      }
      const nextQuote = !destination && !renameHeading.test(title) && quotedName.exec(firstDetail)?.[1];
      const fields = /^v[pc]\s*:/i.test(firstDetail) ? [firstDetail] : [];
      const renameTarget = inlineName?.target?.replace(/[*`]/g, '').trim() ?? title;
      current = items.has(label) || (conflictingName && alternative === undefined) ? null : { heading: title, renameTarget, destination, alternative, nextQuote, descriptions, fields,
        parts, renameValue, recommendation: [title, ...parts.slice(1)].join(' ') };
      items.set(label, current); // duplicate labels are ambiguous, even when only one is selected
    } else if (current && /^\s*[-+*]\s+/.test(line)) {
      const entry = line.replace(/^\s*[-+*]\s+/, '');
      if (/^(?:keys?|links)\s*:/i.test(entry) && !typeName.test(entry.split(':', 2)[1].trim())) continue;
      const group = /^(`[^`]+`(?:,\s*`[^`]+`)+)\s*[—–-]\s*(.+)$/.exec(entry);
      if (group) for (const [, name] of group[1].matchAll(/`([^`]+)`/g)) current.fields.push(`${name} ${group[2]}`);
      else current.fields.push(...entry.replace(/`/g, '').split(/;|,(?![^()]*\)|\s*(?:pk|ai|nn|uq|domain|not null|nullable|opt)\b)/i).map(s => s.trim()));
    } else if (line.trim()) current = null;
  }
  return items;
}

function renameDestination(heading) {
  const arrow = /(?:→|->)\s*/.exec(heading), name = inlineLogicalName.exec(heading);
  const marker = arrow && (!name || arrow.index < name.index) ? arrow : name;
  const to = marker ? null : renameTo.exec(heading);
  if (!marker && !to) return;
  const start = marker ? marker.index + marker[0].length : to[0].length;
  const prefix = marker ? heading.slice(0, marker.index) : to[1];
  const value = heading.slice(start).replace(logicalName, '');
  const destination = readDestination(value);
  return destination && { ...destination, target: prefix, value };
}

function readDestination(text) {
  const marked = nameValue.exec(text);
  if (marked) return { destination: markedName(marked), alternative: readChoice(text.slice(marked[0].length)) };
  if (/^["“`*_]/.test(text)) return null;
  return { destination: text.split(/[,;]|\s+[(–—]/, 1)[0].trim().replace(/\.$/, ''), alternative: readChoice(text, true) };
}

const namesTarget = (heading, name) => new RegExp(`(?<!\\.)${named(name)}(?!\\.[\\p{L}\\p{N}_])`, 'iu').test(heading);

function renameExample(heading, baseModel, aliasMap) {
  const visible = new Set(aliasMap.values());
  const candidates = baseModel.e.flatMap(e => e.a.filter(a => visible.has(a.id) && [a.n, colNameFor(a)].some(column =>
    [column, `${e.n}.${column}`, `${tableNameFor(e)}.${column}`].some(name => namesTarget(heading, name)))).map(a => a.n));
  return candidates.length === 1 ? candidates[0] : undefined;
}

// shortcut: numbered structural builds require explicitly named tables and listed fields in a blank model.
const tableHeading = source => source.heading.split(/\s+[-–—]\s+|\s*[:(]/, 1)[0].trim();
function additions(ops, items, selected, question, earlierQuestion, clarifiedAdvice) {
  const refs = new Map(), textFields = new Set();
  const denied = name => new RegExp(`\\b(?:no|without)\\s+${named(name)}(?:\\s+table\\b|(?=[.!]|$))`, 'iu').test(question);
  if ([...items].some(([key, source]) => source && selected(key) && denied(tableHeading(source)))) throw new Error(BUILD_CONFLICT);
  const label = op => [...items].filter(([, source]) => source && typeof op.n === 'string' && !denied(op.n) &&
    tableHeading(source).toLowerCase() === op.n.toLowerCase()).map(([key]) => key);
  const declarations = new Map(), requested = [];
  const intent = `${earlierQuestion}\n${question}`;
  const includes = [...intent.matchAll(/(?:^|[.!][ \t]+)include\s+([^.!?\r\n]+)/gim)].map(([, sentence]) => sentence);
  const listSeparator = /\s*,\s*(?:and\s+)?|\s+and\s+/i;
  for (const [key, source] of items) {
    if (!source || !selected(key)) continue;
    const name = tableHeading(source);
    const inline = source.heading.slice(name.length).match(/^\s*:\s*(.+)$/)?.[1] ?? '';
    const compact = inline.split(';').flatMap(fragment => {
      const field = fragment.trim().split(/\s+[–—]\s+|\.\s+/, 1)[0];
      const pk = /^(int(?:eger)?)\s+(?:surrogate\s+)?(\w+)\s+primary key\.?$/i.exec(field);
      if (pk) return [`${pk[2]} ${pk[1]} pk`];
      const alternate = /^(\w+)\s+as\s+(?:the\s+)?(?:natural\s+)?alternate key,\s*not null,\s*unique\.?$/i.exec(field);
      if (alternate) return [`${alternate[1]} not null`];
      const typed = /^(\w+)\s+(.+)$/.exec(fragment.trim().replace(/\s+[–—]\s+I assume nullable\b.*$/i, ' nullable').replace(/\.$/, ''));
      const type = typed && typeName.exec(typed[2]);
      return type ? [typed[0].replace(/\s+[–—]\s+(?:or|alternatively)\b/i, ' or')] : [];
    });
    declarations.set(key, [...source.fields, ...compact]);
    for (const sentence of includes) {
      for (const [, list, owner] of sentence.matchAll(/([^;]+?)\s+on\s+(\w+)(?=\s+and\s+|\s*$)\s*(?:and\s+|$)/gi)) {
        if (owner.toLowerCase() !== name.toLowerCase()) continue;
        for (const entry of list.split(listSeparator)) {
          const field = /^(\w+)(?:\s+(.+))?$/.exec(entry.trim());
          if (field && (!field[2] || typeName.exec(field[2])?.[0] === field[2])) requested.push([key, field[1], field[2]]);
        }
      }
    }
  }
  for (const op of ops) if (op?.op === 'addEntity') {
    const labels = label(op);
    if (labels.length === 1) refs.set(op.ref, { label: labels[0], name: op.n });
  }
  const integerKeys = /\binteger primary keys?\b/i.test(intent);
  const required = [...intent.matchAll(/\bevery (\w+) must reference (?:exactly )?one (\w+)\b/gi)]
    .concat([...intent.matchAll(/\bmandatory (\w+) to (\w+) foreign key\b/gi)])
    .map(([, child, parent]) => [child, parent])
    .filter(pair => pair.every(n => label({ n }).some(selected)));
  const mandatory = op => !op.ident && !op.opt && (!op.card || op.card === '1:N');
  const textRefinement = name => {
    const pattern = new RegExp(`\\b(?:(?:store|keep) ([\\w ]+?) as|use (\\w+)) text on ${named(name)}`, 'giu');
    const match = [...intent.matchAll(pattern)].at(-1);
    return match && (match[1] ?? match[2]).toLowerCase().split(/\s+/);
  };
  const refinements = new Map();
  const revisions = adviceItems(clarifiedAdvice);
  const clauses = text => (text.match(/[^.!?\r\n]+[!?]?/g) ?? []).map(clause => clause.replace(/`/g, '').trim());
  const nullability = '(not null|nullable|null|nn|required|mandatory|optional)';
  for (const [key, source] of items) {
    if (!source || !selected(key)) continue;
    const table = tableHeading(source);
    const explicit = new RegExp(`^(?:require|use)\\s+(\\w+)\\s+text[ ,]+${nullability}\\s+on\\s+${named(table)}(?:\\s+as shown in ${key})?!?$`, 'iu');
    const qualified = [...clauses(question), ...clauses(earlierQuestion)].map(clause => explicit.exec(clause)).find(Boolean);
    const words = qualified ? [qualified[1].toLowerCase()] : textRefinement(table);
    if (!words) continue;
    let names = [...new Set([words.join('_'), words[0]])];
    const namedField = `(${names.map(named).join('|')})`;
    const field = new RegExp(`^${namedField}`, 'iu');
    const short = new RegExp(`^(?:keep|make)\\s+${namedField}\\s+${nullability}!?$`, 'iu');
    const optional = new RegExp(`^(?:do not make\\s+${namedField}\\s+(?:required|mandatory|not null)|${namedField}\\s+(?:may|can)\\s+be\\s+left\\s+blank)!?$`, 'iu');
    const neutral = new RegExp(`^(?:(?:use|include)\\s+${namedField}\\s+text|(?:store|keep)\\s+(?:${namedField}|${named(words.join(' '))})\\s+as\\s+text)\\s+on\\s+${named(table)}(?:\\s+instead of \\w+)?!?$`, 'iu');
    const proseField = `${namedField}|${named(names[0].replaceAll('_', ' '))}`;
    const mentions = new RegExp(proseField, 'iu');
    const answer = new RegExp(`^for (?:the )?(?:${proseField}),\\s*(?:(?:yes,\\s*)?it (must be filled in)|(?:no,\\s*)?it (?:may|can) be left blank)!?$`, 'iu');
    const modal = '(?:must|should|may|can|could|would|will)';
    const inversion = new RegExp(`\\b(${modal}|is|was|does)\\s+it\\b`, 'gi');
    const contextual = new RegExp(`\\bit\\s+(?:(?:${modal}|has to|does have to)\\s+)?(?:be|is|was)\\s+(?:not\\s+)?(?:filled in|left blank|required|optional|mandatory|nullable|null)\\b`, 'i');
    const otherFields = [...declarations.values()].flat().flatMap(line => {
      const [, name, type] = /^(\w+)\s+(\w+)/.exec(line.toLowerCase()) ?? [];
      if (!name || mentions.test(name)) return [];
      return [name, name.replaceAll('_', ' '), ...(type === 'date' ? [name.replace(/_on$/, ' date')] : [])];
    });
    const otherSubject = clause => {
      const subject = /^(?:[^,]+,\s*)?(?:for|about|regarding)\s+(?:the\s+)?([^,]+),/i.exec(clause)?.[1];
      return subject && otherFields.includes(subject.trim().toLowerCase());
    };
    // shortcut: only recognized field requests may fall back to the displayed constraint; ask about other wording.
    const decisionsIn = text => {
      let decisions = [];
      for (const clause of clauses(text)) {
        const match = explicit.exec(clause) ?? short.exec(clause);
        const nullable = optional.exec(clause);
        const prose = clause.replace(/['’]s(?=\s)/gi, '');
        const direct = answer.exec(prose);
        const decision = match ? [match[1].toLowerCase(), requiredText(match[2])]
          : nullable ? [(nullable[1] ?? nullable[2]).toLowerCase(), false]
            : direct ? [names[0], !!direct[2]] : null;
        if (decision) {
          if (decisions[0]?.[1] === null) decisions = [];
          decisions.push(decision);
        } else if (!neutral.test(clause) && (mentions.test(prose) || (!otherSubject(prose) && contextual.test(clause.replace(inversion, 'it $1'))))) {
          decisions = [[names[0], null]];
        }
      }
      return decisions;
    };
    const current = decisionsIn(question), prior = decisionsIn(earlierQuestion);
    const revision = revisions.get(key);
    // Only a repeated selected table and the user's text replacement can inherit a displayed field constraint.
    const listed = revision && tableHeading(revision).toLowerCase() === table.toLowerCase()
      ? revision.fields.filter(line => field.test(line)) : [];
    const declared = listed.map(line => {
      const name = field.exec(line)[1], detail = line.slice(name.length);
      const value = /^\s*(?:[:—–-]\s*)?text[ ,]+(not null|nn|nullable|null)[.!]?$/i.exec(detail);
      return [name.toLowerCase(), value ? requiredText(value[1]) : null];
    });
    // A plain schema declaration can be selected. Additional field prose or an unbound reference needs a direct answer.
    const unbound = clause => /\b(?:it|its|they|them|this|that|these|those)\b/i.test(clause) || clause.endsWith('?');
    const lines = clarifiedAdvice.split(/\r?\n/).filter(line => line.trim());
    const pending = lines.some((raw, i) => {
      const line = unbullet(raw).replace(/`/g, '');
      if (mentions.test(line) && !listed.includes(line)) return true;
      const next = lines[i + 1]?.trim();
      return listed.includes(line) && next && !adviceBoundary(next) && !/^[-+*]\s/.test(next) && unbound(next);
    });
    const decisions = current.length ? current : pending ? [[names[0], null]] : prior.length ? prior : declared;
    const nn = decisions[0]?.[1];
    const tableName = [...refs.values()].find(ref => ref.label === key)?.name ?? table;
    const suffix = name => exampleName.test(tableName) && /^\w{1,120}$/.test(name) ? `\t${tableName}\t${name}` : '';
    if (nn === null || decisions.some(([name, value]) => name !== decisions[0][0] || value !== nn)) throw new Error(TEXT_CHOICE + suffix(decisions[0]?.[0] ?? names[0]));
    if (decisions.length) names = [decisions[0][0]];
    refinements.set(key, { words, names, nn, suffix });
  }
  const match = op => {
    if (op.op === 'addEntity') return op.d == null ? label(op) : [];
    const child = refs.get(op.e ?? op.c);
    if (!child) return [];
    const fields = declarations.get(child.label) ?? [];
    if (op.op === 'addAttr' && typeof op.n === 'string' && op.d == null) {
      const name = new RegExp(`^${named(op.n)}`, 'iu');
      const listed = fields.filter(s => name.test(s));
      const refinement = refinements.get(child.label), text = refinement?.words;
      const isText = refinement?.names.includes(op.n.toLowerCase()) && /^text$/i.test(op.t) && !op.pk && !textFields.has(child.label);
      if (isText && refinement.nn !== undefined) {
        if (!!op.nn !== refinement.nn) throw new Error(TEXT_MISMATCH + refinement.suffix(op.n.toLowerCase()));
        textFields.add(child.label);
        return [child.label];
      }
      if (isText && !listed.length && !op.nn) {
        textFields.add(child.label);
        return [child.label];
      }
      if (text && !isText && new RegExp(`^${RegExp.escape(text[0].split('_', 1)[0])}(?:$|[_ -])`).test(op.n.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase())) return [];
      const exact = requested.filter(([label, n]) => label === child.label && op.n.toLowerCase() === n.toLowerCase());
      if (!exact.every(([, , type]) => !type || fieldTypeMatches(type, op.t))) return [];
      if (listed.length && listed.every(field => !/\b(?:fk|foreign key|references?)\b/i.test(field) && !!op.pk === /\b(?:pk|primary key)\b/i.test(field) &&
        (op.pk || !!op.nn === /\b(?:nn|not null)\b/i.test(field)) &&
        fieldTypeMatches(field.slice(op.n.length), op.t))) {
        if (isText) textFields.add(child.label);
        return [child.label];
      }
      if (!listed.length && exact.length && !op.pk && !op.nn) return [child.label];
    }
    if (op.op === 'addRel' && mandatory(op)) {
      const parent = refs.get(op.p);
      if (parent && parent !== child && (fields.some(s => new RegExp(`\\bfk\\s*(?:→|->|to)\\s*${named(parent.name)}.*\\b(?:nn|not null|opt false)\\b`, 'iu').test(s)) ||
        required.some(([c, p]) => c.toLowerCase() === child.name.toLowerCase() && p.toLowerCase() === parent.name.toLowerCase()))) return [child.label, parent.label];
    }
    return [];
  };
  const verify = accepted => {
    for (const sentence of includes.filter(text => !/\bon\b/i.test(text))) for (const name of sentence.split(listSeparator)) {
      if (!/^\w+$/.test(name.trim())) continue;
      const owners = [...declarations].filter(([, fields]) => fields.some(field => new RegExp(`^${named(name.trim())}`, 'iu').test(field)));
      if (owners.length === 1) requested.push([owners[0][0], name.trim()]);
    }
    if (/\ball (?:\w+ )?dates\b/i.test(intent)) for (const [key, fields] of declarations) {
      for (const [, name] of fields.map(field => /^(\w+)\s+DATE\b/i.exec(field)).filter(Boolean)) requested.push([key, name]);
    }
    for (const [key, name] of requested) {
      if (!accepted.some(op => op.op === 'addAttr' && refs.get(op.e)?.label === key && op.n.toLowerCase() === name.toLowerCase())) {
        // Only name a selected, grounded table and a field required by the request.
        const owner = accepted.find(op => op.op === 'addEntity' && label(op).includes(key))?.n;
        const field = declarations.get(key).map(s => /^\w+/.exec(s)?.[0]).find(n => n?.toLowerCase() === name.toLowerCase()) ?? name;
        throw new Error(owner && exampleName.test(owner) && exampleName.test(field) ? `${MISSING_FIELD}\t${owner}.${field}` : MISSING_FIELD);
      }
    }
    for (const [, listed] of intent.matchAll(/\binclude (?:the )?listed ([\w ,]+?) fields\b/gi)) {
      for (const name of listed.split(listSeparator)) {
        if (!accepted.some(op => op.op === 'addAttr' && op.n.toLowerCase() === name.toLowerCase())) throw new Error(MISSING_FIELD);
      }
    }
    for (const key of refinements.keys()) {
      if (!textFields.has(key)) throw new Error('Proposal lacks a requested text field');
    }
    if (integerKeys) for (const [ref, { label }] of refs) {
      const keys = accepted.filter(op => op.op === 'addAttr' && op.e === ref && op.pk);
      const fields = declarations.get(label).filter(s => /\b(?:pk|primary key)\b/i.test(s));
      if (!keys.length || keys.some(op => !/^int(?:eger)?$/i.test(op.t)) ||
        fields.some(field => !keys.some(op => new RegExp(`^${named(op.n)}`, 'iu').test(field)))) throw new Error('Proposal lacks a required integer primary key');
    }
    for (const [child, parent] of required) {
      const ref = n => [...refs].find(([, entry]) => entry.name.toLowerCase() === n.toLowerCase())?.[0];
      const c = ref(child), p = ref(parent);
      if (!c || !p || !accepted.some(op => op.op === 'addRel' && op.c === c && op.p === p && mandatory(op))) throw new Error('Proposal lacks a required relationship');
    }
  };
  return { match, verify };
}

// shortcut: existing-table additions require a complete declaration, including the destination table.
const columnDeclaration = heading => /^add\s+(?<nullability>nullable|not null)\s+(?<column>[\p{L}_][\p{L}\p{N}_]*)\s+(?<type>.+?)\s+to\s+(?<table>.+?)\.?$/iu.exec(heading)
  ?? /^add\s+(?<column>[\p{L}_][\p{L}\p{N}_]*)\s*\(\s*(?<type>.+?)\s*,\s*(?<nullability>nullable|not null)\s*\)\s+to\s+(?<table>.+?)\.?$/iu.exec(heading);
const requiredText = value => /^(?:not null|nn|required|mandatory)$/i.test(value);
const NO_REVIEW = 'DataLabs: this reply did not open Review or change your model.\n\n';
const UNVERIFIED_PREREQUISITES = 'These recommendations may depend on each other, and that could not be checked. Type the full change you want';

function matchesColumnAddition(op, heading, names) {
  const decl = columnDeclaration(heading);
  if (!decl || op.pk || op.d != null) return false;
  const { nullability, column, type, table } = decl.groups;
  return column === op.n && names.includes(table.toLowerCase()) && !!op.nn === /^not null$/i.test(nullability) &&
    typeName.exec(type)?.[0] === type && fieldTypeMatches(type, op.t);
}

const adviceCommand = question => question.trim().replace(/^(?:(?:can|could|would|will)\s+y\s*o\s*u(?:\s+|(?=please\b)))?(?:please[, ]+)?/i, '').replace(/[.?!\s]+$/, '');
const wholeUpdate = question => /^(?:change|revise|update|modify|edit)\s+(?:the|my|this)\s+(?:model|schema)\s+(?:as per|according to|based on|following|using|to reflect)\s+(?:the|your|those)\s+(?:changes|recomm?endations|suggestions)$/i.test(adviceCommand(question));

// shortcut: partial Review supports complete standalone declarations, not free-form dependencies.
function standaloneRecommendations(ops, { question = '', latestAdvice = '', baseModel, aliasMap }, holdDescription, assistantNote) {
  const apply = /^(?:apply|implement|add|make|do)\s+(?:(?:all\s+)?(?:the|your|those)\s+(?:changes?|recomm?endations?|suggestions?)(?:\s+to (?:the|my) model)?|it|them|C\d+(?:\s*(?:[-–—,&]|and\b|to\b)\s*C?\d+)*)$/i;
  const followsAdvice = apply.test(adviceCommand(question)) || wholeUpdate(question);
  if (!latestAdvice || !followsAdvice && !assistantNote) return {};
  const targets = new Map(), names = new Map();
  const register = (id, kind, name) => {
    const key = name.toLowerCase(), target = { id, kind, name, key };
    targets.set(`${kind}:${id}`, target);
    names.set(key, names.has(key) ? null : target);
  };
  for (const e of baseModel.e) {
    register(e.id, 'e', e.n);
    for (const a of e.a) register(a.id, 'a', `${e.n}.${a.n}`);
  }
  const pending = new Set(ops), labels = new Set(), descriptions = new Set(), withheld = new Set();
  let complete = true;
  const lines = latestAdvice.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  // A heading may introduce the list, but no trailing explanation is discarded.
  if (adviceLead.test(lines[0])) lines.shift();
  for (const line of lines) {
    const declaration = /^(C[1-9]\d*):\s*(.+)$/i.exec(unbullet(line).replace(/^\*\*(C[1-9]\d*:)\*\*(?=\s)/i, '$1'));
    if (!declaration) { complete = false; continue; }
    const label = declaration[1].toUpperCase(), heading = declaration[2].replace(/\.$/, '');
    if (labels.has(label)) complete = false;
    labels.add(label);
    const desc = /^(?:Describe (.+?)|(.+?) description)(?::\s*["“]([^"”]+)["”])?$/iu.exec(heading);
    const described = desc && names.get((desc[1] ?? desc[2]).toLowerCase());
    if (described && descriptions.has(described)) complete = false;
    if (described) descriptions.add(described);
    const matching = [...pending].filter(op => {
      const target = targets.get(`${op.a ? 'a' : 'e'}:${aliasMap.get(op.a ?? op.e)}`);
      if (!target || names.get(target.key) !== target) return false;
      if (op.op === 'setAttrDesc' || op.op === 'setEntityDesc') return target === described && (desc[3] === undefined || desc[3] === op.d);
      if (op.op === 'renameAttr' || op.op === 'renameEntity') return /^[\p{L}\p{N}_]+$/u.test(op.n) &&
        new RegExp(`^Rename ${RegExp.escape(target.name)} (?:to |→|->)\\s*${RegExp.escape(op.n)}$`, 'iu').test(heading);
      return op.op === 'addAttr' && !op.nn && matchesColumnAddition(op, heading.replace(/^add a /i, 'Add '), [target.name.toLowerCase()]);
    });
    if (matching.length === 1) pending.delete(matching[0]);
    // The provider may leave out a requested description before applyOps ever sees it.
    const held = described && holdDescription(described.kind, described.id);
    if (held) withheld.add(label);
    if (matching.length !== 1 && (matching.length || !held)) complete = false;
  }
  // An apply-time note can contradict earlier advice. Only whole omission statements about
  // verified withheld items can coexist with a partial Review; never discard unparsed clauses.
  if (withheld.size && assistantNote) for (const line of assistantNote.split(/\r\n?|\n/)) {
    if (!line.trim()) continue;
    const item = /^(C[1-9]\d*)(?::\s+omitted| was not (?:applied|provided)| cannot be applied because the current description was not provided)\.?$/i.exec(line.trim());
    if (!item || !withheld.has(item[1].toUpperCase())) complete = false;
  }
  return { followsAdvice, independent: followsAdvice && complete && pending.size === 0 };
}

function selectionTargets(baseModel) {
  const names = new Map(), counts = new Map();
  const register = (id, kind, aliases) => {
    const distinct = [...new Set(aliases.map(name => name.toLowerCase()))];
    names.set(id, distinct);
    for (const name of distinct) counts.set(kind + name, (counts.get(kind + name) ?? 0) + 1);
  };
  for (const e of baseModel.e) {
    const tables = [e.n, tableNameFor(e)];
    register(e.id, 'e', tables);
    for (const a of e.a) {
      const columns = [a.n, colNameFor(a)];
      register(a.id, 'a', [...columns, ...tables.flatMap(table => columns.map(column => `${table}.${column}`))]);
    }
  }
  return { names, unique: (id, kind) => names.get(id)?.filter(name => counts.get(kind + name) === 1) ?? [] };
}

const namesRename = (source, names) => source && source.alternative === undefined && names.some(name => namesTarget(source.renameTarget, name));

function checkSelection(ops, selected, { latestAdvice = '', clarifiedAdvice = '', baseModel, aliasMap, question, earlierQuestion = '' }, omitted, assistantNote) {
  const items = adviceItems(latestAdvice);
  const held = new Map();
  const build = numberedBuild(baseModel, question)
    ? additions(ops, items, selected, question, earlierQuestion, clarifiedAdvice) : null;
  for (const [label, source] of items) {
    if (!selected(label)) continue;
    if (!source) throw new Error(`Unmatched recommendation ${label}`);
    if (source.alternative !== undefined) {
      const column = renameExample(source.renameTarget, baseModel, aliasMap);
      const second = source.alternative;
      const example = column && exampleName.test(column) && exampleName.test(second) ? `\t${column}\t${second}` : '';
      held.set(label, `${RENAME_CHOICE} ${label}${example}`);
    }
    const text = [source.heading, ...source.fields].join(' ');
    const rel = /\b(?:verb[ -]phrases?|vp|vc)\b/i.test(text) && /\b(R\d+)\b/i.exec(text)?.[1];
    if (rel && !(assistantNote && new RegExp(named(label), 'iu').test(assistantNote) && new RegExp(named(rel), 'iu').test(assistantNote))) {
      omitted.add(`${label} verb phrases for ${rel.toUpperCase()}. Chat cannot edit verb phrases; use the relationship editor.`);
    }
  }
  const { names: targets, unique } = selectionTargets(baseModel), addedColumns = new Set(), covered = new Set();
  const accepted = ops.filter(op => {
    const offender = op?.op === 'addEntity' && typeof op.n === 'string' && exampleName.test(op.n) &&
      [...items.values()].some(item => item && tableHeading(item).toLowerCase() === op.n.toLowerCase()) ? `\t${op.n}` : '';
    if (!op || (Object.hasOwn(op, 'item') && !selected(op.item))) throw new Error(UNSELECTED + offender);
    const label = op.item?.toUpperCase();
    const source = items.get(label)?.heading;
    if (label && !source) throw new Error(`Unmatched recommendation ${label}`);
    const kind = op.a ? 'a' : 'e';
    const names = unique(aliasMap.get(op.a ?? op.e), kind);
    if (/^rename(?:Entity|Attr)$/.test(op.op)) {
      const matches = [...held.keys()].filter(key => {
        const item = items.get(key);
        return (item.alternative === '' || [item.destination, item.alternative].includes(op.n)) &&
          names.some(name => namesTarget(item.renameTarget, name));
      });
      if (matches.length === 1 && (!label || label === matches[0])) return false;
    }
    const verb = /^set(?:Entity|Attr)Desc$/.test(op.op) ? /\b(?:describe|description|define|definition|document)\b/i
      : /^rename(?:Entity|Attr)$/.test(op.op) ? /\b(?:rename|name)\b/i : null;
    const structural = /^add/.test(op.op) ? /\b(?:add|build|create|introduce|link)\b/i : /^del/.test(op.op) ? /\b(?:drop|delete|remove)\b/i : null;
    if (!verb && !build && op.op !== 'addAttr' && source && structural?.test(source)) {
      omitted.add(`${label}: name the structural change directly to review it.`);
      return false;
    }
    if (build && structural) {
      const matched = build.match(op);
      if (!matched.length || !matched.every(selected) || label && !matched.includes(label)) throw new Error(UNSELECTED + offender);
    } else if (op.op === 'addAttr') {
      const matches = [...items].filter(([, item]) => item && matchesColumnAddition(op, item.heading, names));
      const key = matches[0]?.[0], column = `${op.e}\t${op.n}`;
      if (matches.length !== 1 || !selected(key) || label && label !== key || addedColumns.has(column)) throw new Error(UNSELECTED);
      addedColumns.add(column);
    } else {
      const matched = [...items].filter(([, item]) => {
        if (!item || !verb || item.alternative !== undefined) return false;
        const quoted = /:\s*["“]([^"”]+)["”]/.exec(item.heading);
        const heading = quoted ? item.heading.slice(0, quoted.index) : item.heading;
        if (op.op.startsWith('rename')) return !!item.destination && op.n === item.destination && namesRename(item, names);
        if (!names.some(name => namesTarget(heading, name))) return false;
        if (item.descriptions.size) return item.descriptions.size === 1 && item.descriptions.has(op.d);
        const wording = quoted?.[1] ?? item.nextQuote;
        if (verb.test(heading)) return !wording || op.d === wording;
        return !!wording && op.d === wording && names.includes(heading.split(/\s+\(/, 1)[0].trim().toLowerCase());
      }).map(([key]) => key);
      if (label ? !matched.includes(label) : matched.length !== 1 || !selected(matched[0])) throw new Error(UNSELECTED);
      covered.add(label ?? matched[0]);
    }
    delete op.item;
    return true;
  });
  if (!accepted.length && held.size) throw new Error(held.values().next().value);
  for (const value of held.values()) {
    const [reason, column, name] = value.split('\t');
    const label = reason.slice(RENAME_CHOICE.length + 1);
    omitted.add(`${label} offers more than one name. Say which name to use${column ? `, for example: Rename ${column} to ${name}.` : '.'}`);
  }
  if (accepted.length) build?.verify(accepted);
  // A selected rename does not account for a dropped change to a described object.
  if (!build && accepted.some(op => /^rename(?:Entity|Attr)$/.test(op.op))) {
    const described = baseModel.e.flatMap(e => [e, ...e.a]).filter(o => o.d !== undefined);
    for (const [key, item] of items) {
      if (!covered.has(key) && (!item || described.some(o => targets.get(o.id).some(name => namesTarget(item.heading, name))))) {
        return { accepted, incomplete: true };
      }
    }
  }
  if (!build && accepted.some(op => op.op === 'addAttr') &&
    (adviceLines(latestAdvice).some(line => line.trim() && !adviceHeading.test(line)) ||
      [...items.values()].some(item => !item || !columnDeclaration(item.heading)))) {
    const add = accepted.find(op => op.op === 'addAttr' && !op.nn);
    const table = add && baseModel.e.find(e => e.id === aliasMap.get(add.e));
    const example = table && exampleName.test(table.n) && /^\p{L}/u.test(table.n) && typeName.exec(add.t)?.[0] === add.t
      ? `, for example: Add nullable ${add.n} ${add.t} to ${table.n}.` : '.';
    throw new Error(UNVERIFIED_PREREQUISITES + example);
  }
  return { accepted, incomplete: false };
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

const editInstruction = text => text.trim().replace(/^(?:(?:can|could|would|will) you\s+)?(?:please[, ]+)?/i, '').replace(/[.!?]+$/, '');

function singleEntityRename({ baseModel, latestAdvice, question = '', reviewFix }) {
  const chosen = reviewFix && /^([^.!?\r\n]+)[.!?]\s+Why:\s+([^\r\n]+?)\s+Fix:\s+(.*)$/i.exec(reviewFix);
  const cardRename = chosen && renameTo.test(chosen[3]);
  if (!latestAdvice && !cardRename) return;
  // shortcut: only the Review Model prompt's naming-only form and its legacy equivalents are verifiable without structured findings.
  const subject = cardRename && /^(.+?) (?:is a|has a[n]?) (?:vague|unclear) name$/iu.exec(chosen[1])?.[1];
  if (cardRename && (!subject || !/^(?:readers cannot identify it|nobody knows what it holds)[.!]$/i.test(chosen[2]) ||
    !question.endsWith(reviewFix) ||
    !latestAdvice?.replace(/\r?\n[\t ]*(?=(?:Why|Fix):)/gi, ' ').split(/\r?\n/).some(line => line.trim() === reviewFix))) return {};
  const instruction = editInstruction(chosen ? chosen[3] : question);
  // Require the whole action to be a rename. A bare destination is one name, not an unparsed clause.
  const rename = /^(?:logical )?rename\s+(.+?)\s+to\s+(?:([\p{L}\p{N}_]+)|["“`]([^"”`]+)["”`])$/iu.exec(instruction);
  if (!rename) return cardRename ? {} : undefined;
  const [, target, bare, quoted] = rename, name = bare ?? quoted;
  if (!exampleName.test(name)) return cardRename ? {} : undefined;
  const source = target.toLowerCase();
  const bareSource = source.replace(/^the\s+/i, '').replace(/\s+(?:table|entity)$/i, '');
  const matches = baseModel.e.filter(e => (!cardRename || e.n.toLowerCase() === subject.toLowerCase()) &&
    (cardRename && source === 'it' || [source, bareSource].includes(e.n.toLowerCase())));
  if (cardRename || matches.length) return { id: matches.length === 1 ? matches[0].id : undefined, name };
}

// Resolve the current instruction against model identity, not the provider's choice of alias.
function legacyClarification(ops, { baseModel, aliasMap, latestAdvice, question = '' }, selected) {
  if (!latestAdvice || !Array.isArray(ops)) return;
  const instruction = editInstruction(question);
  const change = /^(?:make|set|change|mark)\s+(.+?)\s+(?:(?:to|as)\s+)?(\S+(?:\s+null)?)$/iu.exec(instruction);
  const rename = renameTo.test(instruction) && renameDestination(instruction.split(/\s+without\s+/i)[0]);
  const generic = UNVERIFIED_PREREQUISITES + '.';
  for (const op of ops) {
    if (!selected && op?.op === 'addAttr' && op.nn === true && aliasMap.has(op.e)) {
      const tables = baseModel.e.filter(e => matchesColumnAddition(op, instruction, [e.n.toLowerCase()]));
      if (tables.length !== 1 || tables[0].id !== aliasMap.get(op.e)) return generic;
    }
    const tighten = op?.op === 'setAttrNull' && op.nn === true;
    if (!tighten && op?.op !== 'renameAttr' && op?.op !== 'renameEntity') continue;
    if (selected && !tighten) continue; // Already bound by checkSelection.
    const target = (tighten ? change?.[1] : rename?.target)?.toLowerCase();
    const matches = [], id = aliasMap.get(op.a ?? op.e);
    let column;
    for (const e of baseModel.e) {
      if (!op.a && e.n.toLowerCase() === target) matches.push(e.id);
      if (op.a) for (const a of e.a) {
        const qualified = `${e.n}.${a.n}`;
        if (a.id === id && !a.pk && !a.nn && exampleName.test(e.n) && exampleName.test(a.n)) column = qualified;
        if (a.n.toLowerCase() === target || qualified.toLowerCase() === target) matches.push(a.id);
      }
    }
    if (matches.length === 1 && matches[0] === id && (tighten ? requiredText(change[2]) :
      rename.destination === op.n && rename.alternative === undefined)) continue;
    if (tighten && column) return `Required rule on ${column}: its prerequisites could not be checked. If you want it required, type: Change ${column} to required.`;
    return generic;
  }
}

// Models wrap valid JSON in a code fence. Only a reply that is the fence and nothing else is unwrapped.
const unfence = text => /^\s*```(?:json)?[ \t]*\n([\s\S]*?)\n[ \t]*```\s*$/i.exec(text)?.[1] ?? text;

function withoutQuestionEcho(text, question) {
  const suffix = `\n\n${question.trim()}`;
  const reply = text.trimEnd();
  if (!reply.endsWith(suffix)) return text;
  const array = reply.slice(0, -suffix.length).trim();
  return array.startsWith('[') && array.endsWith(']') ? array : text;
}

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

function checkedCandidate(ops, job) {
  const { baseModel, aliasMap } = job;
  const { record, finish, holdDescription, descriptionOmissions } = require('./ai-invariant').invariant(job);
  const candidate = require('./ai-proposal').applyOps({ model: baseModel, ops, aliases: aliasMap, uid, record, holdDescription, preservePhysical: job.allowNotes });
  // Match commit()'s logical normalization before proving it stayed within the allow-list.
  const pending = syncFks(candidate);
  const synced = structuredClone(baseModel), open = new Set(syncFks(synced).map(p => `${p.rel}:${p.key}`));
  const unresolved = pending.find(p => !open.has(`${p.rel}:${p.key}`));
  if (unresolved) throw new Error(`Proposal cannot resolve recursive foreign key at /r/${unresolved.rel}`);
  syncConcepts(candidate); syncPhysical(candidate);
  if (jsonBytes(candidate) > jsonBytes(baseModel) + GROWTH_MAX) throw new Error('Proposal grows the model too much.');
  const reply = finish(candidate);
  refuseDamage(synced, candidate, { ...job, ops });
  return { reply, holdDescription, descriptionOmissions };
}

const label = i => `C${i + 1}`;
const visibleRows = groups => groups.flatMap(({ label, rows }) => rows.filter(r => !r.path.startsWith('/seq/')).map(row => ({ label, ...row })));
function describeChange({ label, kind, name, entityName, path, before, after }) {
  const target = kind === 'a' ? `${entityName}.${name}` : name;
  const field = path.split('/').at(-1);
  if (label === 'Additions') {
    if (kind === 'a' && !after?.fk) return `Add ${after?.pk ? 'primary key ' : ''}${after?.pk || after?.nn ? 'not null' : 'nullable'} ${name} ${after?.t} to ${entityName}${after?.d === undefined ? '' : ` (description: ${JSON.stringify(after.d)})`}`;
    if (kind === 'r') return `Add ${after.card} relationship ${target} (${after.opt ? 'optional' : 'required'}${after.ident ? ', identifying' : ''})`;
    return `Add ${kind === 'e' ? 'table ' : ''}${target}${kind === 'e' && after.d !== undefined ? ` (description: ${JSON.stringify(after.d)})` : ''}`;
  }
  if (label === 'Deletions') return `Remove ${target}`;
  if (label === 'Renames') return `Rename ${kind === 'a' ? `${entityName}.` : ''}${before} to ${after}`;
  if (label === 'Descriptions') return `${target} description: ${JSON.stringify(after)}`;
  return `Change ${target} ${field === 't' ? 'type' : field === 'nn' ? 'nullability' : field} to ${field === 'nn' ? after ? 'not null' : 'nullable' : JSON.stringify(after)}`;
}

const adviceReasons = {
  [NO_KEY]: 'It links from a table with no primary key.',
  [NO_COLUMNS]: 'It adds a table with no columns.',
  [KEY_LOST]: 'It changes an existing primary key. Make that change yourself.',
  [FK_RENAME]: 'It renames a foreign key column. Rename it yourself.',
  'Proposal deletes a described object': 'It deletes something that has a description. Delete it yourself.',
};
function adviceReason(message) {
  if (Object.hasOwn(adviceReasons, message)) return adviceReasons[message];
  if (/^Invalid proposal op \d+: unknown operation$/.test(message)) return 'This kind of change is not supported.';
  if (/^Invalid proposal op \d+: unknown or invalid reference$/.test(message)) return 'DataLabs could not identify the table, column or link to change.';
  if (/^Invalid proposal op \d+: link description not allowed$/.test(message)) return 'A link description is not supported.';
  return 'DataLabs could not check this change.';
}

function alternateKeyNote(op, { baseModel, aliasMap }) {
  const entity = baseModel.e.find(e => e.id === aliasMap.get(op.e));
  if (!entity || Object.keys(op).length !== 3 || !Array.isArray(op.a) || !op.a.length || new Set(op.a).size !== op.a.length) return;
  const columns = op.a.map(ref => entity.a.find(a => a.id === aliasMap.get(ref))?.n);
  if (columns.every(Boolean)) return `Cannot add alternate key on ${columns.map(n => `${entity.n}.${n}`).join(', ')}. ${manualKey}`;
}

function prepareAdvice(text, job) {
  const data = parseOps(unfence(text));
  const { recommendations } = data ?? {};
  if (Object.keys(data ?? {}).length !== 1 || !Array.isArray(recommendations) || !recommendations.length || recommendations.length > 12) throw new Error(NOT_JSON);
  let total = 0;
  const ready = [], entries = [], protectedTargets = new Set();
  const targets = ops => ops.flatMap(op => [op.a ?? (op.op !== 'addAttr' ? op.e : undefined), op.p, op.c].filter(Boolean));
  for (const [i, entry] of recommendations.entries()) {
    const { operations, requires } = entry ?? {};
    if (Array.isArray(operations) && (total += operations.length) > 30) throw new Error(NOT_JSON);
    // Keep the label, but never carry a malformed item's operations into selection.
    if (Object.keys(entry ?? {}).length !== 2 || !Array.isArray(operations) || !operations.length) {
      entries.push({ note: 'The reply has missing change details or an unexpected format.' });
      continue;
    }
    if (requires !== null && (!Array.isArray(requires) || requires.some(n => !Number.isInteger(n) || n < 1 || n > i) || new Set(requires).size !== requires.length)) {
      entries.push({ note: 'The reply did not identify valid prerequisites for this change.' });
      continue;
    }
    let note, rows;
    const keys = operations.filter(op => op?.op === 'addAlternateKey');
    const keyNotes = keys.map(op => alternateKeyNote(op, job));
    if (keys.length) note = keyNotes.every(Boolean) ? keyNotes.join(' ') : 'Could not verify which columns need an alternate key.';
    else try {
      const result = checkedCandidate(operations, job);
      note = result.descriptionOmissions(true).notes?.join(' ');
      if (note) for (const op of operations) if (/^set(?:Entity|Attr)Desc$/.test(op.op)) protectedTargets.add(op.a ?? op.e);
      rows = visibleRows(result.reply.groups);
    } catch (error) { note = adviceReason(error?.message); }
    entries.push({ requires, operations, note, rows, unknownKey: keyNotes.includes(undefined) });
  }
  const answer = entries.map(({ requires, operations, note, rows, unknownKey }, i) => {
    const missing = requires?.filter(n => !ready[n - 1]?.operations);
    note ??= requires === null ? 'This change needs a decision or a check outside the model.'
      : missing.length ? `Requires ${missing.map(n => label(n - 1)).join(', ')}, which cannot be reviewed.`
      : targets(operations).some(ref => protectedTargets.has(ref)) ? 'This change shares a target with a protected description.'
      : !rows?.length ? 'This change does not alter the model.' : undefined;
    ready.push(note ? { note, ...(unknownKey && { unknownKey }) } : { requires, operations });
    return `${label(i)}: ${note ? `Not included. ${note}` : rows.map(describeChange).join('; ')}${!note && requires.length ? ` (requires ${requires.map(n => label(n - 1)).join(', ')})` : ''}`;
  }).join('\n');
  checkedCandidate(ready.flatMap(item => item.operations ?? []), job);
  return { answer, plan: ready };
}

function selectAdvice(ops, job) {
  const { plan, question } = job;
  const numbered = /^(?:(?:can|could|would|will) you\s+)?(?:please[, ]+)?(?:apply|implement|build)\s+(?:only\s+)?C?\d+(?:\s*(?:[-–—,&]|\band\b|\bto\b)\s*C?\d+)*(?:\s+only)?[.\s]*$/i.test(question.trim());
  const selected = numbered && selectedItems(question);
  if (!job.wholeAdvice && !selected) return { clarify: NO_REVIEW + UNVERIFIED_PREREQUISITES + '.' };
  const picks = ops?.[0]?.apply;
  if (ops?.length !== 1 || Object.keys(ops[0] ?? {}).length !== 1 || !Array.isArray(picks) || !picks.length || new Set(picks).size !== picks.length ||
    picks.some(item => !plan.some((_, i) => item === label(i)) || selected && !selected(item))) throw new Error(UNSELECTED);
  if (plan.some(({ operations }, i) => operations && (!selected || selected(label(i))) && !picks.includes(label(i)))) return { clarify: NO_REVIEW + UNVERIFIED_PREREQUISITES + '.' };
  if (plan.some(({ unknownKey }, i) => unknownKey && (!selected || selected(label(i))))) return { clarify: NO_REVIEW + 'Which columns need the alternate key?' };
  const accepted = new Set(), omitted = [];
  const operations = plan.flatMap(({ operations, requires, note }, i) => {
    const item = label(i);
    if (selected && !selected(item)) return [];
    if (note) { if (picks.includes(item) || job.wholeAdvice || selected) omitted.push(`${item}: ${note}`); return []; }
    if (!picks.includes(item)) return [];
    const missing = requires.filter(n => !accepted.has(n));
    if (missing.length) { omitted.push(`${item}: requires ${missing.map(n => label(n - 1)).join(', ')}.`); return []; }
    accepted.add(i + 1);
    return operations;
  });
  const result = operations.length ? checkedCandidate(operations, job) : undefined;
  if (result?.descriptionOmissions(false).notes?.length) throw new Error(UNSELECTED);
  return { ...(result?.reply ?? {}), ...(omitted.length && { omitted: omitted.join('\n') }) };
}

function renameContext(source, name, names, physical) {
  const { value, part, before } = source.renameValue ?? {};
  const marked = value && nameValue.exec(value);
  const end = marked ? markedName(marked) === name && marked[0].length : value?.startsWith(name) &&
    /^(?:$|[\s.!?,;:(–—])/u.test(value.slice(name.length)) && name.length;
  if (!end || part < 0) return source.destination === name ? source.recommendation : undefined;
  // The destination parser owns the span. Only a verified subject and known no-op context may be discarded.
  const subject = source.renameTarget.replace(/["“”]/g, '').replace(/[:,\s]+$/, '').trimStart();
  const cleanSubject = subject.replace(/^(?:logical )?rename (?:of\s+)?|,?\s+(?:logical rename|logical name)$/gi, '')
    .replace(/^the\s+|\s+(?:table|entity|column)$/gi, '').trim().toLowerCase();
  const matchesSubject = names.includes(cleanSubject) || names.includes(cleanSubject.replace(/^(?:this\s+)?(?:table|entity)\s+/, ''));
  const parts = source.parts.toSpliced(part, 1, before, value.slice(end));
  if (part && matchesSubject) parts.shift();
  else if (!part && !matchesSubject) parts.unshift(source.heading);
  return parts.map(text => {
    const context = (text ?? '').replace(/^[\s.!?,;:–—]+/u, '').trim();
    const fact = context.replace(/^[\s([]+|[\s.!?)\]]+$/g, '').replace(/[*`]/g, '');
    if (/^(?:physical name (?:unchanged|kept)|recommended)$/i.test(fact) ||
      /^physical name:\s*/i.test(fact) && fact.replace(/^physical name:\s*/i, '') === physical) return '';
    return context;
  }).filter(Boolean).join(' ');
}

function legacyRenameConfirmation(ops, job, selected) {
  if (!Array.isArray(ops) || !ops.some(op => /^rename(?:Entity|Attr)$/.test(op?.op))) return;
  if (ops.length > 500) throw new Error('Expected a list of at most 500 proposal operations');
  const { latestAdvice = '', question, baseModel, aliasMap } = job;
  const picks = [...adviceItems(latestAdvice)];
  if (!selected && (!job.wholeAdvice || picks.length !== 1)) return;
  selected ||= () => true;
  const lines = adviceLines(latestAdvice);
  const first = lines.findIndex(line => adviceHeading.test(line) && !adviceRange.test(line));
  const preamble = lines.slice(0, first).map(unbullet).filter(line => line && !adviceLead.test(line));
  const { unique } = selectionTargets(baseModel);
  const generic = { clarify: NO_REVIEW + UNVERIFIED_PREREQUISITES + '.' };
  for (const edit of ops) {
    if (!/^rename(?:Entity|Attr)$/.test(edit?.op) || typeof edit.n !== 'string' || Object.hasOwn(edit, 'item') && typeof edit.item !== 'string') continue;
    const column = edit.op === 'renameAttr', id = aliasMap.get(column ? edit.a : edit.e);
    const owner = baseModel.e.find(e => column ? e.a.some(a => a.id === id) : e.id === id);
    if (!owner) continue;
    const attr = column && owner.a.find(a => a.id === id), names = unique(id, column ? 'a' : 'e');
    const matches = picks.flatMap(([item, source]) => {
      if (!namesRename(source, names)) return [];
      const extra = renameContext(source, edit.n, names, attr ? colNameFor(attr) : tableNameFor(owner));
      return extra === undefined ? [] : [[item, extra, source.destination === edit.n]];
    });
    const exact = matches.filter(([, , bound]) => bound);
    const eligible = exact.length ? exact : matches;
    const tagged = typeof edit.item === 'string' && edit.item.toUpperCase();
    const match = tagged ? matches.find(([item]) => item === tagged) : eligible.length === 1 && eligible[0];
    if (!match || !selected(match[0])) continue;
    const [item, context] = match;
    const extra = [...preamble, context].filter(Boolean).join(' ');
    if (!extra) continue;
    const clauses = extra.split(/[.!?](?=\s|$)|;/).map(clause => clause.trim().replace(/^because /i, '')).filter(Boolean);
    if (clauses.length && clauses.every(clause => unchangedKey.test(clause) || keyFact.test(clause)) && !keyClauses(extra, { e: [owner] }).length) continue;
    // Only a single, explicitly selected rename has an exact local confirmation path.
    if (ops.length !== 1 || picks.filter(([label]) => selected(label)).length !== 1 || !exampleName.test(edit.n) ||
      !job.wholeAdvice && !new RegExp(`^(?:apply|implement|build)\\s+(?:only\\s+)?${item}(?:\\s+only)?$`, 'i').test(adviceCommand(question))) return generic;
    const { item: _, ...rename } = edit;
    const { reply } = checkedCandidate([rename], job);
    if (!reply.counts.Renames) return generic;
    const name = attr ? `${owner.n}.${attr.n}` : owner.n;
    const key = keyClauses(extra, { e: [owner] }).some(clause => alternateKey.test(clause));
    const omitted = `${item}: “${extra}” was not checked or applied.${key ? ` ${manualKey}` : ''}`;
    return {
      clarify: `${key ? 'The Assistant cannot create alternate keys. ' : ''}${item} also says: “${extra}”\n\nReview only the rename from ${name} to ${edit.n}, without checking or applying the rest of ${item}? Reply yes or no.`,
      renameConfirmation: { ...reply, omitted, item },
    };
  }
}

function legacyKeyReview({ baseModel, aliasMap, latestAdvice = '', wholeAdvice }, selected) {
  if (!selected && !wholeAdvice) return;
  const visible = new Set(aliasMap.values());
  const catalog = { e: baseModel.e.filter(e => visible.has(e.id)) };
  const sources = [...adviceItems(latestAdvice)].filter(([item]) => !selected || selected(item));
  const keys = sources.flatMap(([item, source]) => {
    if (!source) return [];
    const owner = catalog.e.find(e => e.n.toLowerCase() === source.renameTarget.toLowerCase());
    const rename = owner && source.destination && `Rename ${owner.n} to ${source.destination}`;
    const simple = selected && rename && source.recommendation.toLowerCase().startsWith(rename.toLowerCase());
    const rest = keyClauses(source.recommendation, owner ? { e: [owner] } : catalog, simple ? rename : undefined);
    return rest.length ? [[item, rest]] : [];
  });
  if (!keys.length) return;
  const exact = keys.map(([item, clauses]) => `${item}: ${clauses.map(clause => `“${clause}”`).join('; ')}`).join('\n');
  if (!keys.every(([, clauses]) => clauses.every(clause => alternateKey.test(clause)))) {
    return { clarify: `${exact}. I could not verify whether these instructions are independent. Which change should I make on its own? Describe it directly.` };
  }
  const others = sources.filter(([id]) => !keys.some(([key]) => key === id)).map(([id]) => id);
  const retry = others.length ? ` ${others.join(', ')} ${others.length === 1 ? 'was not opened for review. Ask for it' : 'were not opened for review. Ask for them'} again without ${keys.map(([id]) => id).join(', ')}. Describe the change directly.` : '';
  return { clarify: `The Assistant cannot create alternate keys. Your model has not changed. ${manualKey}${retry}\n${exact}` };
}

// The caller supplies rootOf(M), aliasMap, sentText, scope and switches from its trusted preview.
// Pass the provider's text, or ops already parsed. signal stops the worker.
async function propose(job, signal) {
  requireLogical(job); // mount identity would be lost crossing the thread boundary
  return offThread('ai-worker.js', job, { ms: 10_000, mb: 512, signal });
}

if (isMainThread) module.exports = { propose, numberedBuild, selectedItems, wholeUpdate, NOT_JSON, KEY_LOST, KEPT, FK_RENAME, NO_KEY, NO_COLUMNS, REVERSED, UNSELECTED, BUILD_CONFLICT, MISSING_FIELD, RENAME_CHOICE, TEXT_CHOICE, TEXT_MISMATCH };
else {
  try {
    requireLogical(workerData);
    const { text, proposalEnvelope } = workerData;
    if (workerData.recommend) { parentPort.postMessage({ ok: true, reply: prepareAdvice(text, workerData) }); return; }
    const selected = workerData.allowNotes && selectedItems(workerData.question);
    const raw = selected && !proposalEnvelope && !workerData.lines && typeof text === 'string' ? withoutQuestionEcho(text, workerData.question) : text;
    const parsed = raw === undefined ? workerData.ops : parseOps(proposalEnvelope ? raw : unfence(raw));
    if (proposalEnvelope && (!Array.isArray(parsed?.operations) || Object.keys(parsed).length !== 1)) throw new Error(NOT_JSON);
    let ops = proposalEnvelope ? parsed.operations : parsed;
    if (Array.isArray(ops) && jsonBytes(ops) > OPS_MAX) throw new Error('Proposal JSON exceeds 2 MB.');
    const guidance = workerData.lines && explain(ops, workerData.lines);
    if (guidance && !ops.length) { parentPort.postMessage({ ok: true, reply: guidance }); return; }
    const first = workerData.allowNotes && text !== undefined && Array.isArray(ops) ? ops[0] : undefined;
    const note = value => typeof value === 'string' && value.length <= 1000 ? value.trim() || undefined : undefined;
    const keys = entry => entry && Object.keys(entry).length;
    let attachedNote;
    const clarify = ops?.length === 1 && keys(first) === 1 ? note(first.clarify) : undefined;
    // A bounded standalone omission is prose, not an operation, even when returned last or in operation form.
    const omission = entry => note(keys(entry) === 1 ? entry.omitted
      : selected && keys(entry) === 2 && entry.op === 'omitted' ? entry.d : undefined);
    let assistantNote = omission(first), renameHold;
    if (workerData.allowNotes && !workerData.lines && !workerData.plan && workerData.baseModel.e.length) {
      const edits = Array.isArray(ops) && ops.filter((op, i) => !(i === 0 || i === ops.length - 1) || !omission(op)).map((op, i) => {
        if (i || typeof op?.op !== 'string' || !note(op.omitted)) return op;
        const { omitted: _, ...edit } = op;
        return edit;
      });
      const clarification = legacyRenameConfirmation(edits, workerData, selected);
      const hold = clarification?.renameConfirmation ? clarification : legacyKeyReview(workerData, selected);
      if (hold) { parentPort.postMessage({ ok: true, reply: hold }); return; }
      renameHold = clarification;
    }
    if (clarify || assistantNote && ops.length === 1) {
      parentPort.postMessage({ ok: true, reply: clarify ? { clarify } : { assistantNote } });
      return;
    }
    if (workerData.plan) { parentPort.postMessage({ ok: true, reply: selectAdvice(ops, workerData) }); return; }
    if (assistantNote) ops.shift();
    let omitted, incomplete;
    if (selected && Array.isArray(ops)) {
      if (first && !assistantNote && ops.length > 1 && (assistantNote = omission(ops.at(-1)))) ops.pop();
      if (ops.length > 500) throw new Error('Expected a list of at most 500 proposal operations');
      // Some providers attach commentary to the first edit; show only its validated operation and app-generated omissions.
      if (!assistantNote && typeof first?.op === 'string' && typeof first.omitted === 'string' && first.omitted.length <= 1000) {
        attachedNote = note(first.omitted);
        delete first.omitted;
      }
      const notes = new Set();
      ({ accepted: ops, incomplete } = checkSelection(ops, selected, workerData, notes, assistantNote));
      omitted = [...notes].join('\n');
      if (!ops.length && (assistantNote || omitted)) {
        parentPort.postMessage({ ok: true, reply: { ...(omitted && { omitted }), ...(assistantNote && { assistantNote }) } });
        return;
      }
    }
    // A vague apply is not permission to build or remove a competing design.
    if (workerData.alternatives && Array.isArray(ops) && ops.some(op => /^(?:add|del)/.test(op?.op))) {
      parentPort.postMessage({ ok: true, reply: { clarify: 'Which alternative should I use? Name the option or the specific edits you want to apply.' } });
      return;
    }
    const rename = !guidance && !selected && singleEntityRename(workerData);
    const [edit] = rename && Array.isArray(ops) ? ops : [];
    if (rename && (!rename.id || ops?.length !== 1 || assistantNote || edit?.op !== 'renameEntity' ||
      workerData.aliasMap.get(edit.e) !== rename.id || edit.n !== rename.name)) {
      parentPort.postMessage({ ok: true, reply: { clarify: NO_REVIEW + UNVERIFIED_PREREQUISITES + '.' } });
      return;
    }
    const { reply, holdDescription, descriptionOmissions } = checkedCandidate(ops, workerData);
    const { followsAdvice, independent } = !guidance && workerData.allowNotes
      ? standaloneRecommendations(ops, workerData, holdDescription, assistantNote ?? attachedNote) : {};
    const hasChanges = reply.groups.some(g => g.rows.length);
    const held = descriptionOmissions(!hasChanges || independent, followsAdvice && !selected && assistantNote);
    if (renameHold && !held.coupled) { parentPort.postMessage({ ok: true, reply: renameHold }); return; }
    if (held.notes?.length) {
      omitted = [omitted, ...held.notes].filter(Boolean).join('\n');
      const heldText = [...held.heldText];
      if (assistantNote) assistantNote = assistantNote.split(/\r\n?|\n/).filter(line => !heldText.some(text => line.includes(text))).join('\n');
    }
    const reason = !guidance && !held.coupled && (incomplete ? UNVERIFIED_PREREQUISITES + '.' :
      !independent && !rename && legacyClarification(ops, workerData, selected));
    if (reason) {
      parentPort.postMessage({ ok: true, reply: { clarify: NO_REVIEW + reason } });
      return;
    }
    if (guidance) {
      guidance.ground(reply.model, reply.groups.find(g => g.label === 'Additions').rows);
      reply.trace = guidance.trace;
    }
    parentPort.postMessage({ ok: true, reply: { ...(!held.coupled && reply), ...(omitted && { omitted }), ...(assistantNote && { assistantNote }) } });
  } catch (e) {
    if (e?.message?.startsWith(UNVERIFIED_PREREQUISITES)) parentPort.postMessage({ ok: true, reply: { clarify: e.message } });
    else parentPort.postMessage({ ok: false, error: e instanceof SyntaxError ? NOT_JSON : String(e?.message || e) });
  }
}
