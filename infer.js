// Inference options of the SQL import (Import Database SQL File). All off by default: nothing is guessed unless asked.
//   inferPrimaryKeys / inferFkFromIndexes / inferFkFromNames work on the neutral schema (reverse.js) BEFORE it becomes a model; inferDomains works on the model afterwards.
const INF = (() => {
  const node = typeof require === 'function', lc = s => String(s).toLowerCase();
  const D = node ? require('./ddl.js') : { canon };
  const sameType = (a, b) => D.canon(a.type) === D.canon(b.type);
  const col = (t, n) => t.columns.find(c => lc(c.name) === lc(n));

  // A table with no primary key takes its unique index (or unique constraint) with the FEWEST columns; the first one wins a tie. That index is the key now, so it is not listed twice.
  function inferPrimaryKeys(S) {
    let n = 0;
    for (const t of S.tables) {
      if (t.pk.length) continue;
      const cands = [...t.uniques.map(u => ({ cols: u.cols, from: 'uniques', ref: u })), ...t.indexes.filter(i => i.unique).map(i => ({ cols: i.cols, from: 'indexes', ref: i }))].filter(c => c.cols.every(x => col(t, x)));
      cands.sort((a, b) => a.cols.length - b.cols.length);
      const c = cands[0]; if (!c) continue;
      t.pk = [...c.cols]; t[c.from] = t[c.from].filter(x => x !== c.ref); t.columns.forEach(x => { if (t.pk.some(p => lc(p) === lc(x.name))) x.nullable = false; }); n++;
    }
    return n;
  }
  // A child index whose leading columns are a parent's primary key (same names, same types, in order) is a foreign key. When it is the child's own key (and longer than the parent's), the
  // relationship is identifying: reverse.js makes that so because the foreign key columns are part of the child's key.
  function inferFkFromIndexes(S) {
    let n = 0;
    for (const c of S.tables) for (const p of S.tables) {
      if (c === p || !p.pk.length) continue;
      const lists = [...(c.pk.length > p.pk.length ? [c.pk] : []), ...c.indexes.map(i => i.cols), ...c.uniques.map(u => u.cols)];
      for (const cols of lists) {
        const lead = cols.slice(0, p.pk.length); if (lead.length < p.pk.length) continue;
        if (!lead.every((x, i) => col(c, x) && col(p, p.pk[i]) && lc(x) === lc(p.pk[i]) && sameType(col(c, x), col(p, p.pk[i])))) continue;
        if (c.fks.some(f => f.cols.some(x => lead.some(y => lc(x) === lc(y))))) continue; // a declared foreign key already covers these columns
        c.fks.push({ cols: lead, refTable: p.name, refCols: [...p.pk] }); n++; break;
      }
    }
    return n;
  }
  // A non-key column named like a parent's single primary key column (and of the same type) is a foreign key to it. Not identifying; role names are never inferred.
  function inferFkFromNames(S, ignoreCase) {
    let n = 0; const eq = (a, b) => (ignoreCase ? lc(a) === lc(b) : a === b);
    for (const c of S.tables) for (const p of S.tables) {
      if (c === p || p.pk.length !== 1) continue;
      const k = col(p, p.pk[0]);
      for (const x of c.columns) {
        if (!eq(x.name, p.pk[0]) || !sameType(x, k) || c.pk.some(y => lc(y) === lc(x.name)) || c.fks.some(f => f.cols.some(y => lc(y) === lc(x.name)))) continue;
        c.fks.push({ cols: [x.name], refTable: p.name, refCols: [...p.pk] }); n++;
      }
    }
    return n;
  }
  // One domain per column name and datatype; the same name with another datatype is a second domain, named name_2, name_3 ... Foreign key columns take their parent's.
  function inferDomains(M, uid) {
    const made = new Map(), count = new Map(); let n = 0;
    for (const e of M.e) for (const a of e.a) {
      if (a.fk || a.dom) continue;
      const key = lc(a.n) + '|' + D.canon(a.t) + '|' + JSON.stringify(a.pt || {});
      if (!made.has(key)) { const k = (count.get(lc(a.n)) || 0) + 1; count.set(lc(a.n), k); const dm = { id: uid(), n: k === 1 ? a.n : `${a.n}_${k}`, t: a.t, ...(a.pt ? { pt: a.pt } : {}) }; (M.domains = M.domains || []).push(dm); made.set(key, dm); n++; }
      a.dom = made.get(key).id;
    }
    return n;
  }
  return { inferPrimaryKeys, inferFkFromIndexes, inferFkFromNames, inferDomains };
})();
if (typeof module !== 'undefined') module.exports = INF;
