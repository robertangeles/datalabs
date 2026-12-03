// Capacity Planning (pure): the sizes the Capacity Planning utility reports.
//   Average Row Size = the sum of the columns' Avg. Widths; Tables = rows x Average Row Size / 1024; an index = rows x the sum of its columns' widths / 1024 (K = 1024 bytes).
//   No page, fill factor or per-row overhead is applied (the Growth Parameters are not modelled). Table size is always 0.0K on PostgreSQL.
//   Data growth: Percent compounds once per period; Rows grows linearly. Projections look 3 months (90 days), 6 months (180) and 1 year (365) ahead; "per Month" is 365/12 days.
// Widths of other types (below), a fractional number of periods (not rounded), Quarter (a quarter of a year), and a Maximum Size that only reports.
const CAPX = (() => {
  const node = typeof require === 'function';
  const DD = node ? require('./ddl.js') : { physicalSchema, physicalModel, ptype, PLATFORM };
  const GEN = { akIdx: true, ieIdx: true, fkIdx: true, udts: false }; // every index; a user datatype is sized as its base type (a UDT of decimal(12,2) = 9)
  const PER_DAYS = { day: 1, week: 7, month: 365 / 12, quarter: 365 / 4, year: 365 }, HORIZON = { 1: 30, 3: 90, 6: 180, 12: 365 }; // months -> days (1 month = 30 days in Growth Analysis)
  // Allocated width of a physical type. SQL Server char(n) = n, int = 4, decimal(12,2) = 9; PostgreSQL integer 4, date 4, varchar(n) n + 4, numeric(10,2) 12, decimal(12,2) 14, time without time zone 6;
  // Oracle VARCHAR2(n) n, NUMBER(38,0) 20, NUMBER(12,2) 7, NUMBER(10,2) 6, NUMBER(1,0) 1, TIMESTAMP(6) 7, CLOB 2048. PostgreSQL numeric = precision + 2 and Oracle NUMBER = ceil((precision + 1) / 2) beyond the precisions listed
  // (it fits all four listed: 1, 10, 12, 38; Oracle's documented ceil(precision / 2) + 1 gives 2 for NUMBER(1,0), not 1), an Oracle NUMBER without a precision as 38, and every type not listed.
  const NUM = { smallint: 2, int2: 2, tinyint: 1, bit: 1, boolean: 1, bool: 1, int: 4, int4: 4, integer: 4, serial: 4, bigint: 8, int8: 8, bigserial: 8, real: 4, float4: 4, float: 8, float8: 8, 'double precision': 8, double: 8, money: 8, date: 4, time: 8, datetime: 8, smalldatetime: 4, timestamp: 8, timestamptz: 8, uuid: 16, uniqueidentifier: 16, bytea: 4 };
  function allocWidth(ty, d) {
    const t = String(ty).trim().toLowerCase().replace(/\s+/g, ' '), m = /^([a-z][a-z0-9 ]*?)\s*(?:\(\s*(\d+)\s*(?:,\s*(\d+))?\s*\))?(?:\s.*)?$/.exec(t); if (!m) return 8;
    const base = m[1].replace(/ (with|without) time zone$/, ''), n = m[2] === undefined ? undefined : +m[2];
    if (/^(n?var)?char(2|acter)?( varying)?$/.test(base) || /^(var)?binary$/.test(base)) { const w = n === undefined ? 1 : n; return d === 'postgres' ? w + 4 : /^n/.test(base) ? 2 * w : w; }
    if (/^(decimal|numeric|number)$/.test(base)) { const p = n === undefined ? (d === 'oracle' ? 38 : 18) : n; return d === 'postgres' ? p + 2 : d === 'oracle' ? Math.ceil((p + 1) / 2) : p <= 9 ? 5 : p <= 19 ? 9 : p <= 28 ? 13 : 17; }
    if (d === 'postgres' && base === 'time' && !/with time zone/.test(t)) return 6;
    if (d === 'oracle' && base === 'timestamp') return 7;
    if (base in NUM) return NUM[base];
    if (d === 'oracle' && /^n?(clob|blob)$/.test(base)) return 2048; // Oracle CLOB = 2048, the BlobBlock Size parameter's default
    return /^(text|ntext|clob|blob|json|jsonb|xml|image|string)/.test(base) ? 100 : 8;
  }
  // The columns of a table as the Capacity Planning grid lists them: Column | Datatype | Nulls | Alloc. Width | Avg. Width | Percent Null.
  function columns(M, e, d) {
    const S = DD.physicalSchema(M, null, d, GEN), t = S.tables.find(x => x.key === e.id); if (!t) return [];
    return t.columns.map(c => { const a = e.a.find(x => x.id === c.key), cap = (a && a.cap) || {}, alloc = allocWidth(c.type, d), nul = c.nullable;
      return { id: c.key, name: c.name, type: c.type, nulls: nul ? 'NULL' : 'NOT NULL', alloc, avg: cap.aw !== undefined ? cap.aw : alloc, pn: nul ? (cap.pn !== undefined ? cap.pn : 0) : null }; });
  }
  const rowsAt = (cap, days) => { // rows after `days` of growth
    const start = cap.rows || 0; if (!cap.dyn || !cap.grow) return start;
    const n = days / PER_DAYS[cap.per || 'day'];
    return cap.unit === 'rows' ? start + cap.grow * n : start * Math.pow(1 + cap.grow / 100, n);
  };
  // The Sizing Estimates of one table, in K: Average Row Size, and Tables | Index(es) at Initial and 3, 6, 12 months. o.idx: which indexes count (pk, ak, fk, ie; PK by default).
  function estimate(M, e, d, o = {}) {
    const S = DD.physicalSchema(M, null, d, GEN), t = S.tables.find(x => x.key === e.id); if (!t) return null;
    const cap = e.cap || {}, cs = columns(M, e, d), w = new Map(cs.map(c => [c.name, c.avg])), row = cs.reduce((s, c) => s + c.avg, 0), want = o.idx || { pk: true };
    const idxW = [...(want.pk && t.pk.length ? [t.pk] : []), ...t.indexes.filter(i => want[i.kind]).map(i => i.cols)].reduce((s, cs2) => s + cs2.reduce((x, n) => x + (w.get(n) || 0), 0), 0);
    const at = days => { const r = rowsAt(cap, days); return { rows: r, table: d === 'postgres' ? 0 : r * row / 1024, index: r * idxW / 1024 }; }; // PostgreSQL: the table size is 0.0K whatever the rows
    return { row, name: t.name, ts: e.st && e.st.ts, initial: at(0), p1: at(HORIZON[1]), p3: at(HORIZON[3]), p6: at(HORIZON[6]), p12: at(HORIZON[12]), max: cap.max ? { rows: cap.max, table: d === 'postgres' ? 0 : cap.max * row / 1024, index: cap.max * idxW / 1024 } : null };
  }
  const fmt = kb => { let v = kb, u = 'K'; for (const next of ['M', 'G', 'T']) if (v >= 1024) { v /= 1024; u = next; } return v.toFixed(1) + u; };
  // Growth Analysis: one row per table (Object Name, Type, Location, Initial, Projected, Maximum) and a Total, projected `months` ahead (1, 3, 6 or 12).
  function analysis(M0, d, o = {}) {
    const M = DD.physicalModel(M0).M; // the tables the physical model has: its mappings applied, or its own if independent
    const months = HORIZON[o.months] ? o.months : 1, key = months === 1 ? 'p1' : 'p' + months, rows = [];
    for (const e of M.e.filter(x => !x.lo && !x.dng).sort((a, b) => (a.n < b.n ? -1 : a.n > b.n ? 1 : 0))) {
      const x = estimate(M, e, d, o); if (!x) continue;
      rows.push({ name: x.name, type: 'Table', location: x.ts || 'unspecified', initial: x.initial.table, projected: x[key].table, maximum: x.max ? x.max.table : null });
    }
    const sum = k => rows.reduce((s, r) => s + (r[k] || 0), 0);
    return { rows, total: { name: 'Total', initial: sum('initial'), projected: sum('projected'), maximum: rows.some(r => r.maximum !== null) ? sum('maximum') : null } };
  }
  return { allocWidth, columns, rowsAt, estimate, analysis, fmt, PER_DAYS, HORIZON };
})();
if (typeof module !== 'undefined') module.exports = CAPX;
