// DR-12: redact SQL code for display to the assistant, not for execution.
const unsafe = () => new Error('Cannot safely mask SQL text');

// Model.TARGETS: these are the SQL writer dialects, not platform family IDs.
const DIALECTS = new Map([
  ['postgres', { nested: true, dollar: 'tagged', escapes: 'session', prefixes: /^(?:b|e|n|x)$/i }],
  ['mysql', { backtick: true, ambiguousDouble: true, escapes: 'session',
    prefixes: /^(?:b|n|x|_(?:ascii|binary|latin1|latin2|utf8|utf8mb3|utf8mb4|utf16|utf16le|utf32|ucs2|cp1250|cp1251|cp850|cp932|big5|gbk|sjis))$/i }],
  ['sqlserver', { nested: true, bracket: true, ambiguousDouble: true, prefixes: /^n$/i }],
  ['oracle', { prefixes: /^n$/i }],
  ['db2', { nested: true, prefixes: /^(?:g|gx|n|nx|ux|x)$/i }],
  ['sqlite', { backtick: true, bracket: true, ambiguousDouble: true, prefixes: /^x$/i }],
  ['databricks', { nested: true, backtick: true, ambiguousDouble: true, dollar: 'bare', escapes: true, prefixes: /^(?:r|x)$/i }],
  ['snowflake', { slashComment: true, dollar: 'bare', escapes: true, prefixes: /^x$/i }],
]);
const ORACLE_CLOSE = new Map([['[', ']'], ['{', '}'], ['(', ')'], ['<', '>']]);

function quotedEnd(text, start, close, doubled = true, escapes = false) {
  for (let i = start + 1; i < text.length; i++) {
    if (escapes && text[i] === '\\') i++;
    else if (text[i] === close) {
      if (doubled && text[i + 1] === close) i++;
      else return i + 1;
    }
  }
  throw unsafe();
}

function stringEnd(text, start, escapes, doubled = true) {
  const end = quotedEnd(text, start, "'", doubled, escapes === true);
  // NO_BACKSLASH_ESCAPES / standard_conforming_strings can move the end of a literal.
  if (escapes === 'session' && end !== quotedEnd(text, start, "'", doubled, true)) throw unsafe();
  return end;
}

function delimitedEnd(text, start, delimiter) {
  const end = text.indexOf(delimiter, start);
  if (end < 0) throw unsafe();
  return end + delimiter.length;
}

function oracleEnd(text, start) {
  const codePoint = text.codePointAt(start);
  if (codePoint === undefined) throw unsafe();
  const open = String.fromCodePoint(codePoint);
  if (/\s/.test(open)) throw unsafe();
  return delimitedEnd(text, start + open.length, (ORACLE_CLOSE.get(open) ?? open) + "'");
}

function blockEnd(text, start, nested) {
  let depth = 1;
  for (let i = start + 2; i < text.length - 1; i++) {
    if (text[i] === '/' && text[i + 1] === '*') {
      if (!nested) throw unsafe();
      depth++; i++;
    } else if (text[i] === '*' && text[i + 1] === '/') {
      if (--depth === 0) return i + 2;
      i++;
    }
  }
  throw unsafe();
}

function lineEnd(text, start, dialect) {
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === '\\' && dialect === 'databricks') {
      if (text[i + 1] === '\n') { i++; continue; }
      if (text[i + 1] === '\r' && text[i + 2] === '\n') { i += 2; continue; }
    }
    if (c === '\r' && text[i + 1] !== '\n' && dialect !== 'postgres') throw unsafe();
    if (c === '\r' || c === '\n') return i;
  }
  return text.length;
}

function dashComment(text, i, mysql) {
  if (text[i] !== '-' || text[i + 1] !== '-') return false;
  if (!mysql || i + 2 === text.length) return true;
  // MySQL requires whitespace or a control after --. Don't guess at non-ASCII whitespace.
  const after = text[i + 2];
  if (/[^\x00-\x7f]/.test(after) && /\s/.test(after)) throw unsafe();
  return /[\x00-\x20\x7f]/.test(after);
}

function commentEnd(text, start, nested, dialect) {
  const mysql = dialect === 'mysql';
  const directive = (mysql || dialect === 'databricks') && (text[start + 2] === '+' ||
    (mysql && (text[start + 2] === '!' || text.startsWith('M!', start + 2))));
  const end = blockEnd(text, start, nested && !directive);
  if (!directive) return end;
  // A directive can be lexed as SQL. Don't trust a close that could be inside a quoted token or line comment.
  const close = end - 2;
  for (let i = start + 3; i < close;) {
    const c = text[i];
    if (c === '"' || text.startsWith('$$', i)) throw unsafe();
    if (c === "'") i = stringEnd(text, i, 'session');
    else if (c === '`') i = quotedEnd(text, i, c);
    else if ((mysql && c === '#') || dashComment(text, i, mysql)) i = lineEnd(text, i + 1, dialect);
    else i++;
    if (i > close) throw unsafe();
  }
  return end;
}

// Some dialects accept '...' as a name. There, mask only where the preceding SQL proves it is a value.
const VALUE_WORDS = new Set(['default', 'like', 'between', 'and', 'or', 'not', 'then', 'else', 'when']);
const VALUE_CALLS = new Set(['coalesce', 'concat', 'ifnull', 'isnull', 'nullif', 'replace', 'strftime', 'datetime']);
const CLAUSES = new Set(['select', 'from', 'where', 'group', 'order', 'having', 'into', 'set', 'values', 'table', 'update', 'on', 'join']);
const NAME_SLOTS = new Set(['table', 'into', 'references', 'join', 'from', 'on', 'exists', '.']);
const PREDICATE_CLAUSES = new Set(['select', 'where', 'having', 'on']);

function requireValues(tokens, sqlite) {
  const frames = [{}];
  let statement;
  tokens.forEach((token, k) => {
    const prev = tokens[k - 1], before = tokens[k - 2], next = tokens[k + 1], frame = frames[frames.length - 1];
    if (k === 0 || prev === ';') statement = token;
    if (token === 'select') statement = token; // a query has no column COMMENT clause
    if (token === ';') frames.splice(0, frames.length, {});
    if (token === '(') {
      const call = VALUE_CALLS.has(prev) && !NAME_SLOTS.has(before) && !(sqlite && before === 'view');
      frames.push({ call, values: call || prev === 'in' || prev === 'default' ||
        frame.clause === 'values' && (prev === 'values' || prev === ','),
        predicate: prev === 'check' || prev === 'default' || frame.predicate || PREDICATE_CLAUSES.has(frame.clause) });
    } else if (token === ')') {
      // SQLite CTE column lists end in AS [NOT] MATERIALIZED (...), or AS (...).
      // An ordinary call can have an AS alias but not this suffix.
      if (sqlite && frame.quotedCall && next === 'as') {
        let body = k + 2;
        if (tokens[body] === 'not' && tokens[body + 1] === 'materialized') body++;
        if (tokens[body] === 'materialized') body++;
        if (tokens[body] === '(') throw unsafe();
      }
      if (frames.length > 1) frames.pop();
    } else if (CLAUSES.has(token)) {
      // SQLite ON can belong to a table constraint, not a join predicate.
      if (!sqlite || token !== 'on' || ['from', 'join'].includes(frame.clause)) frame.clause = token;
    }
    if (token !== "'") return;
    if (frame.call) frame.quotedCall = true;
    const listed = frame.values && !frame.clause && (prev === '(' || prev === ',') && [',', ')'].includes(next);
    const selected = (prev === 'select' || prev === 'distinct' || prev === ',' && frame.clause === 'select') &&
      [undefined, ';', ',', ')', 'from', 'as', '|', '+', '?'].includes(next);
    const compared = /^[=<>+\-*/%|&]$/.test(prev ?? '') ||
      VALUE_WORDS.has(prev) && ![undefined, 'select', ',', '.'].includes(before) &&
        (!sqlite || prev !== 'like' || frame.predicate || PREDICATE_CLAUSES.has(frame.clause)) ||
      prev === 'comment' && (statement === 'create' || statement === 'alter') && ![',', '.'].includes(before);
    if (next === '.' || next === '(' || !(listed || selected || compared)) throw unsafe();
  });
}

/** Mask a known SQL fragment. The caller must withhold the entire field if this throws. */
function maskCode(text, dialect) {
  const rules = DIALECTS.get(dialect);
  if (typeof text !== 'string' || !rules || text.includes('\0')) throw unsafe();
  const mysql = dialect === 'mysql', pg = dialect === 'postgres', spark = dialect === 'databricks';
  const nonAsciiSpace = /[^\S\t\n\v\f\r ]|\u0085/;
  const dollarTag = /\$(?:[a-z_\u0080-\uffff][a-z0-9_\u0080-\uffff]*)?\$/iy;
  const word = spark ? /[a-z_\u0080-\uffff][a-z0-9_\u0080-\uffff]*/iy
    : /[a-z_\u0080-\uffff][a-z0-9_$\u0080-\uffff]*/iy;
  const parts = [];
  const tokens = []; // lower-cased code tokens; "'" marks a quoted value, '?' an executable comment
  let literal = 0, comment = 0, copied = 0, i = 0;
  function replace(end, placeholder) {
    parts.push(text.slice(copied, i), placeholder);
    copied = i = end;
  }
  const redact = end => replace(end, `'<lit${++literal}>'`);
  while (i < text.length) {
    const c = text[i], next = text[i + 1];
    const at = i, literals = literal, comments = comment;
    if (dashComment(text, i, mysql) || (mysql && c === '#') || (rules.slashComment && c === '/' && next === '/')) {
      replace(lineEnd(text, i + 1, dialect), `/*<cmt${++comment}>*/`);
    } else if (c === '/' && next === '*') replace(commentEnd(text, i, rules.nested, dialect), `/*<cmt${++comment}>*/`);
    else if (c === '*' && next === '/') throw unsafe();
    else if (c === "'") redact(stringEnd(text, i, rules.escapes));
    else if (c === '"') {
      // SQL modes (MySQL, SQL Server, Databricks) or name resolution (SQLite) can make this a string.
      if (rules.ambiguousDouble) throw unsafe();
      i = quotedEnd(text, i, c);
    } else if (c === '`') {
      if (!rules.backtick) throw unsafe();
      i = quotedEnd(text, i, c);
    } else if (c === '[' && rules.bracket) i = quotedEnd(text, i, ']', dialect === 'sqlserver');
    else if (c === '$') {
      dollarTag.lastIndex = i;
      const tag = dollarTag.exec(text)?.[0];
      if (!tag) i++;
      else {
        if (nonAsciiSpace.test(tag) || rules.dollar !== 'tagged' && !(rules.dollar === 'bare' && tag === '$$')) throw unsafe();
        redact(delimitedEnd(text, i + tag.length, tag));
      }
    } else if ((pg || dialect === 'db2') && (c === 'U' || c === 'u') && next === '&' && text[i + 2] === "'") {
      redact(stringEnd(text, i + 2, false));
    } else {
      word.lastIndex = i;
      const name = word.exec(text)?.[0];
      if (!name) i++;
      else {
        if (nonAsciiSpace.test(name)) throw unsafe();
        const quote = i + name.length;
        if (text[quote] !== "'") i = quote;
        else if (dialect === 'oracle' && /^n?q$/i.test(name)) redact(oracleEnd(text, quote + 1));
        else if (rules.prefixes.test(name)) {
          const prefix = name.toLowerCase(), raw = spark && prefix === 'r';
          let escapes = raw ? false : rules.escapes;
          if (pg && prefix !== 'n') escapes = prefix === 'e';
          redact(stringEnd(text, quote, escapes, !raw));
        } else i = quote;
      }
    }
    if (comment !== comments) {
      if (mysql && (text[at + 2] === '!' || text.startsWith('M!', at + 2))) tokens.push('?');
    } else if (literal !== literals) tokens.push(c === '$' ? '$' : "'");
    else if (!/^[\t\n\v\f\r ]+$/.test(text.slice(at, i))) tokens.push(text.slice(at, i).toLowerCase());
  }
  if (rules.ambiguousDouble) requireValues(tokens, dialect === 'sqlite');
  parts.push(text.slice(copied));
  return parts.join('');
}

module.exports = { maskCode };
