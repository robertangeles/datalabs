'use strict';

const QUOTED = String.raw`"(?:\\[^\r\n]|[^"\\\r\n])*"|'(?:\\[^\r\n]|[^'\\\r\n])*'`;
const HEADER = String.raw`(?:authorization|(?:x-(?:goog-)?)?api-key)`;
const PLAIN_HEADER = new RegExp(String.raw`(?<![\w-])${HEADER}[ \t]*[:=][ \t]*([^\r\n]+)`, 'dgi');
const QUOTED_HEADER = new RegExp(String.raw`["']${HEADER}["'][ \t]*:[ \t]*(?:(${QUOTED})(?=[ \t]*(?:[,}\]]|$))|([^\r\n]+))`, 'dgim');
const BEARER = /\bBearer[ \t]+([^\s"',;<>[\](){}]+)/dgi;

// Keys and passwords a person might type into a question. Group 1, or the whole match, is masked.
// shortcut: known key shapes and labelled values only; add a shape when a provider is added.
const LABEL = '(?:password|passwd|pwd|passphrase|secret|token|(?:api|access|account|secret)[_ -]?key)';
// Not a secret: an SQL type, NULL, or a qualified column such as sessions.token.
const TYPE = String.raw`(?:n?varchar2?|n?char|(?:n|tiny|medium|long)?text|string|n?clob|blob|binary|varbinary|bytea|raw|uuid|uniqueidentifier|(?:tiny|small|medium|big)?int|int[248]|integer|(?:big|small)?serial|number|numeric|decimal|real|float[48]?|double|(?:small)?money|bool|boolean|bit|date|datetime2?|datetimeoffset|time|timetz|timestamp|timestamptz|rowversion|interval|jsonb?|xml|(?:not[ \t]+)?null)`;
// Quotes must pair up around each part: "s"."token" is a column, "s.token" is a string. A lone closing quote belongs to the sentence.
const name = part => String.raw`(?:${part}|"${part}"|\[${part}\]|\x60${part}\x60)`;
const COLUMN = String.raw`(?:${name('\\w+')}\.)+${name(String.raw`(?:\w*(?:${LABEL}|key)|(?:\w*_)?id)`)}["\x60]?`;
const PLAIN = String.raw`(?:${TYPE}[[(]|(?:${TYPE}|${COLUMN})[,;.?!:)}\]]*(?:\s|$))`;
const SECRETS = [
  /(?<![A-Za-z0-9])(?:(?:sk|xai)-[\w-]{16,}|[rs]k_(?:live|test)_\w{10,}|(?:hf|gsk|npm)_[A-Za-z0-9]{20,}|whsec_[\w+/=-]{16,}|GOCSPX-[\w-]{16,}|ya29\.[\w-]{16,}|SG\.[\w-]{16,}\.[\w-]{16,}|AIza[\w-]{30,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|xox[a-z]-[\w-]{10,}|(?:AKIA|ASIA)[A-Z0-9]{16}|LLM\|\d+\|[\w-]+|eyJ[\w-]{16,}(?:\.[\w-]+)*)/dg,
  /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|$)/dg,
  /:\/\/[^\s:/@]{0,128}:(\S{1,256})@/dg,
  // SQL: PASSWORD 'x', IDENTIFIED BY 'x'. Repeats because '' escapes a quote.
  new RegExp(String.raw`(?:password\s+(?=')|identified\s+by\s+(?:password\s+)?)((?:${QUOTED})+)`, 'dgi'),
  // After "is", or alone on the next line, only a value with a digit counts. Markdown marks and brackets around the label are not the value.
  new RegExp(String.raw`${LABEL}["'*_\x60]*(?:[ \t]*\]["'\]*_\x60]*)?(?:(?:[ \t]+is)?[ \t]*[:=][:=>]*(?![:=>])(?:[*_\x60]+(?=\s))?[ \t]*(?:(?:\r?\n[ \t]*){1,2}(?=\S*\d)(?=\S+[ \t]*(?:[\r\n]|$)))?(?![*_\x60]+\s)|[ \t]+is[ \t]+(?=\S*\d))(?!${PLAIN})((?:${QUOTED})?\S*)`, 'dgi'),
];
const redactQuestion = text => redact(text, undefined, SECRETS);

// Progress is cumulative. Hold ambiguous suffixes until the next update supplies a boundary.
const KEY_START = /(?<![A-Za-z0-9])(?:(?:sk|xai|GOCSPX|glpat|xox[a-z])-|(?:[rs]k|hf|gsk|npm|whsec|gh[pousr]|github_pat)_|ya29\.|SG\.|AIza|AKIA|ASIA|LLM\||eyJ)|:\/\//;
const VALUE_START = new RegExp(String.raw`(?:${LABEL}|identified\s+by)(?:\s+["']|["'*_\x60\] \t]*(?:is[ \t]+|[:=][:= >*_\x60\t]*(?:\r?\n[ \t]*){0,2}))`, 'gi');
function redactPartial(text) {
  const tail = text.match(/(?:^|\s)(\S*)$/)[1];
  const key = tail.search(KEY_START);
  let end = key < 0 ? text.length : text.length - tail.length + key;
  // A quoted SQL password can span words; a labelled value may not match until a digit arrives.
  const lineStart = text.lastIndexOf('\n') + 1;
  for (const match of text.matchAll(VALUE_START)) {
    const value = match.index + match[0].length;
    if (value < lineStart) continue;
    if (value >= text.length - tail.length || /["']/.test(text.slice(value - 1, value + 1))) {
      end = Math.min(end, value);
      break;
    }
  }
  return redactQuestion(text.slice(0, end));
}

function redact(text, key, secrets = []) {
  if (typeof text !== 'string') return '';
  let mask = '[redacted]';
  let marked;
  // Match on the original text and merge overlaps, so one mask cannot split another match.
  const mark = (pattern, range) => {
    for (const { indices } of text.matchAll(pattern)) {
      const [start, end] = range(indices);
      if (start < end) (marked ??= new Uint8Array(text.length)).fill(1, start, end);
    }
  };
  if (typeof key === 'string' && key) {
    const bytes = Buffer.from(key), base64 = bytes.toString('base64');
    const variants = new Set([key, JSON.stringify(key).slice(1, -1), base64, base64.replace(/=+$/, ''), bytes.toString('base64url')]);
    const patterns = [...variants].sort((a, b) => b.length - a.length).map(value => RegExp.escape(value));
    try {
      // Percent digits are case-insensitive; the rest of the key is not.
      const url = encodeURIComponent(key);
      if (!variants.has(url)) patterns.unshift(url.split(/(%[0-9A-F]{2})/).map((part, i) => i % 2
        ? part.replace(/[A-F]/g, digit => `[${digit}${digit.toLowerCase()}]`) : RegExp.escape(part)).join(''));
    } catch { /* A lone surrogate has no URL encoding. */ }
    mask = ['[redacted]', '[hidden]'].find(candidate => [...variants].every(value => !candidate.includes(value) && !value.includes(candidate))) ?? '';
    mark(new RegExp(patterns.join('|'), 'dg'), indices => indices[0]);
  }
  mark(QUOTED_HEADER, ([, quoted, malformed]) => quoted ? [quoted[0] + 1, quoted[1] - 1] : malformed);
  mark(PLAIN_HEADER, indices => indices[1]);
  mark(BEARER, indices => indices[1]);
  for (const pattern of secrets) mark(pattern, indices => indices[1] ?? indices[0]);
  if (!marked) return text;

  let output = '', cursor = 0;
  for (let start; (start = marked.indexOf(1, cursor)) !== -1;) {
    output += text.slice(cursor, start) + mask;
    cursor = marked.indexOf(0, start);
    if (cursor === -1) return output;
  }
  return output + text.slice(cursor);
}

module.exports = { redact, redactQuestion, redactPartial };