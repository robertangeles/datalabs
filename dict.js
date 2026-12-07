// Data dictionary import (pure): read a CSV of Table / Column / Description (what the dictionary export and the "Data dictionary" macro write),
// match it to the model by name, and show what would change before anything does.
const DICT = (() => {
  const node = typeof require === 'function';
  const MD = node ? require('./model.js') : { separatorLine, CONTROL, ent, attr };
  const DDL = node ? require('./ddl.js') : { tname, cname };
  const LIMITS = { bytes: 5 * 1024 * 1024, rows: 100000, desc: 4000 };

  // RFC 4180: quoted fields, doubled quotes, CRLF or LF, a BOM; the delimiter is the commonest of , ; tab in the header line.
  function parseCsv(text) {
    text = String(text).replace(/^\uFEFF/, ''); const head = text.split(/\r?\n/, 1)[0], delim = [',', ';', '\t'].map(d => [d, head.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
    const rows = []; let row = [], f = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
      else if (c === '"' && f === '') q = true;
      else if (c === delim) { row.push(f); f = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); f = ''; if (row.some(v => v !== '')) rows.push(row); row = []; if (rows.length > LIMITS.rows) throw new Error('The file has too many rows.'); }
      else f += c;
    }
    if (q) throw new Error('A quoted value is never closed.');
    row.push(f); if (row.some(v => v !== '')) rows.push(row);
    return rows;
  }
  const lc = s => String(s).trim().toLowerCase();
  const unguard = v => (/^'[=+\-@\t\r]/.test(v) ? v.slice(1) : v); // the exports put a ' in front of a cell that would be read as a formula

  // -> {updates: [{kind, id, entity, column?, from, to}], unmatched: [text], same: n}. Throws when the header has no Table / Description column.
  function plan(M, text) {
    if (String(text).length > LIMITS.bytes) throw new Error('The file is larger than 5 MB.');
    const rows = parseCsv(text); if (rows.length < 2) throw new Error('The file has no rows.');
    const h = rows[0].map(lc), at = names => h.findIndex(v => names.includes(v)), ti = at(['table', 'entity', 'table name', 'entity name']), ci = at(['column', 'attribute', 'column name', 'attribute name']), di = at(['description', 'definition', 'comment', 'comments', 'column description']);
    if (ti < 0 || di < 0) throw new Error('The first row must name a Table (or Entity) column and a Description column.');
    const byTable = new Map(); for (const e of M.e) { for (const n of new Set([lc(e.n), lc(DDL.tname(e))])) if (!byTable.has(n)) byTable.set(n, e); }
    const updates = [], unmatched = []; let same = 0; const seen = new Set();
    for (const r of rows.slice(1)) {
      const tn = (r[ti] || '').trim(), cn = ci >= 0 ? (r[ci] || '').trim() : '', desc = unguard(r[di] || '').replace(/\r\n?/g, '\n').trim();
      if (!tn) continue;
      const e = byTable.get(lc(tn)); if (!e) { unmatched.push(`${tn}${cn ? '.' + cn : ''}: no such table`); continue; }
      const a = cn ? e.a.find(x => lc(x.n) === lc(cn) || lc(DDL.cname(x)) === lc(cn)) : null; if (cn && !a) { unmatched.push(`${tn}.${cn}: no such column`); continue; }
      const target = a || e, key = target.id; if (seen.has(key)) { unmatched.push(`${tn}${cn ? '.' + cn : ''}: listed twice (the first one is used)`); continue; } seen.add(key);
      if (desc.length > LIMITS.desc) { unmatched.push(`${tn}${cn ? '.' + cn : ''}: description longer than ${LIMITS.desc} characters`); continue; }
      if (MD.CONTROL && MD.CONTROL.test(desc.replace(/\n/g, ' '))) { unmatched.push(`${tn}${cn ? '.' + cn : ''}: description has control characters`); continue; }
      if (desc && MD.separatorLine(desc)) { unmatched.push(`${tn}${cn ? '.' + cn : ''}: description has a line a SQL client would run as a command`); continue; }
      if ((target.d || '') === desc) { same++; continue; }
      updates.push({ kind: a ? 'column' : 'entity', id: key, entity: e.n, column: a && a.n, from: target.d || '', to: desc });
    }
    return { updates, unmatched, same };
  }
  function apply(M, updates) { // an empty description removes the existing one
    for (const u of updates) { const o = u.kind === 'column' ? MD.attr(M, u.id) : MD.ent(M, u.id); if (!o) continue; if (u.to) o.d = u.to; else delete o.d; }
    return updates.length;
  }
  return { parseCsv, plan, apply, LIMITS };
})();
if (typeof module !== 'undefined') module.exports = DICT;
