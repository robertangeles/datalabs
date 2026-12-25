'use strict';

const QUOTED = String.raw`"(?:\\[^\r\n]|[^"\\\r\n])*"|'(?:\\[^\r\n]|[^'\\\r\n])*'`;
const HEADER = String.raw`(?:authorization|(?:x-(?:goog-)?)?api-key)`;
const PLAIN_HEADER = new RegExp(String.raw`(?<![\w-])${HEADER}[ \t]*[:=][ \t]*([^\r\n]+)`, 'dgi');
const QUOTED_HEADER = new RegExp(String.raw`["']${HEADER}["'][ \t]*:[ \t]*(?:(${QUOTED})(?=[ \t]*(?:[,}\]]|$))|([^\r\n]+))`, 'dgim');
const BEARER = /\bBearer[ \t]+([^\s"',;<>[\](){}]+)/dgi;

function redact(text, key) {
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
  if (!marked) return text;

  let output = '', cursor = 0;
  for (let start; (start = marked.indexOf(1, cursor)) !== -1;) {
    output += text.slice(cursor, start) + mask;
    cursor = marked.indexOf(0, start);
    if (cursor === -1) return output;
  }
  return output + text.slice(cursor);
}

module.exports = { redact };