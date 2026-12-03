// XML Schema (XSD) generation (pure): one complex type per entity, the whole model as a root element holding rows of each, a key per primary key
// and a keyref per foreign key, so a document that validates also has consistent references. Descriptions become xs:documentation.
const XSD = (() => {
  const node = typeof require === 'function';
  const MD = node ? require('./model.js') : { type, typeSrc, fkLinks, fkNul, linkOf, fkCols };
  const DDL = node ? require('./ddl.js') : { tname, cname };
  const x = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
  // A name must be an XML NCName: letters, digits, . - _ , not starting with a digit, no colon.
  const ncname = s => { let n = String(s).trim().replace(/[^\p{L}\p{N}._-]+/gu, '_').replace(/^[^\p{L}_]/u, '_$&'); return n || '_'; };
  const unique = (name, taken) => { let n = name, i = 2; while (taken.has(n.toLowerCase())) n = `${name}_${i++}`; taken.add(n.toLowerCase()); return n; };

  // A logical SQL type -> {base, facets:[[name, value]]}
  function xsType(t) {
    const m = /^\s*([A-Za-z][A-Za-z0-9 /]*?)\s*(?:\(\s*(\d+)\s*(?:,\s*(\d+)\s*)?\))?\s*$/.exec(String(t || '')), n = m ? m[1].toUpperCase().replace(/\s+/g, ' ').split('/')[0] : '', a = m && m[2] ? +m[2] : null, b = m && m[3] ? +m[3] : null;
    if (/^(INT|INTEGER|MEDIUMINT|SERIAL)$/.test(n)) return { base: 'xs:int' };
    if (n === 'SMALLINT') return { base: 'xs:short' }; if (n === 'BIGINT') return { base: 'xs:long' }; if (n === 'TINYINT') return { base: 'xs:byte' };
    if (/^(NUMERIC|DECIMAL|NUMBER|MONEY|SMALLMONEY)$/.test(n)) return { base: 'xs:decimal', facets: [...(a ? [['totalDigits', a]] : []), ...(b !== null ? [['fractionDigits', b]] : [])] };
    if (/^(FLOAT|REAL)$/.test(n)) return { base: 'xs:float' }; if (/^DOUBLE/.test(n)) return { base: 'xs:double' };
    if (/^(BOOLEAN|BOOL|BIT)$/.test(n)) return { base: 'xs:boolean' };
    if (n === 'DATE') return { base: 'xs:date' }; if (n === 'TIME') return { base: 'xs:time' }; if (/^(TIMESTAMP|DATETIME|DATETIME2|TIMESTAMPTZ)/.test(n)) return { base: 'xs:dateTime' };
    if (/^(VARCHAR|CHAR|NVARCHAR|NCHAR|VARCHAR2|CHARACTER VARYING|CHARACTER)$/.test(n)) return { base: 'xs:string', facets: a ? [['maxLength', a]] : [] };
    if (/^(BLOB|BINARY|VARBINARY|BYTEA|IMAGE|LARGE BINARY)$/.test(n)) return { base: 'xs:base64Binary' };
    return { base: 'xs:string' }; // TEXT, CLOB, JSON, UUID and anything unknown: text
  }
  const doc = d => (d ? `<xs:annotation><xs:documentation>${x(d)}</xs:documentation></xs:annotation>` : '');
  const simple = (t, len = true) => { const r = xsType(t); if (!len && r.facets) r.facets = r.facets.filter(f => f[0] !== 'maxLength' && f[0] !== 'totalDigits' && f[0] !== 'fractionDigits'); return r.facets && r.facets.length ? { base: r.base, facets: r.facets, inline: `<xs:simpleType><xs:restriction base="${r.base}">${r.facets.map(([k, v]) => `<xs:${k} value="${v}"/>`).join('')}</xs:restriction></xs:simpleType>` } : { type: r.base, base: r.base }; };

  // Options (the XML Schema Generation wizard; the defaults reproduce the one-click output this app always wrote):
  //   names: 'logical' | 'physical'; root; encoding; standalone 'yes' | 'no' | ''; comment {kind: 'xml' | 'documentation' | 'appinfo', text} (blank: the generated note);
  //   namespaces [{prefix, uri}]; targetNamespace; defaultNamespace; elementFormDefault / attributeFormDefault 'qualified' | 'unqualified' | '';
  //   docs (definitions as annotations), nillable, pk, fk (include key columns), compositor 'sequence' | 'choice' | 'all', defaults (attribute defaults), minOccursNull, length (datatype length),
  //   entities (ids to include; default all). Everything typed is validated here and escaped: it ends up in markup.
  const bad = m => { throw new Error('XML Schema options: ' + m); };
  const uri = (v, what) => { const s = String(v === undefined || v === null ? '' : v).trim(); if (/[\u0000-\u001f\u007f]/.test(s) || s.length > 500) bad(`${what} is not valid`); return s; };
  const prefixOf = v => { const s = String(v || '').trim(); if (!/^[A-Za-z_][\w.-]{0,40}$/.test(s) || /^(xs|xml|xmlns)/i.test(s)) bad(`"${s}" is not a usable namespace prefix`); return s; };
  const oneOf = (v, list, what) => { if (v === undefined || v === '') return list[0]; if (!list.includes(v)) bad(`${what} must be one of ${list.join(', ')}`); return v; };
  const NUMERIC = /^xs:(int|short|long|byte|decimal|float|double)$/;
  // A SQL default that is a plain literal valid for the element's type -> its XML text; anything else (functions, expressions) is left out.
  function xsDefault(def, base, facets) {
    const d = String(def === undefined || def === null ? '' : def).trim(), q = /^'((?:[^']|'')*)'$/.exec(d), s = q ? q[1].replace(/''/g, "'") : null;
    if (NUMERIC.test(base)) return /^-?\d+$/.test(d) || (/^xs:(decimal|float|double)$/.test(base) && /^-?\d+\.\d+$/.test(d)) ? d : null;
    if (base === 'xs:boolean') return /^(0|1|true|false)$/i.test(d) ? d.toLowerCase() : null;
    if (s === null || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s)) return null;
    const max = (facets || []).find(f => f[0] === 'maxLength');
    if (max && s.length > max[1]) return null;
    if (base === 'xs:date') return /^\d{4}-\d\d-\d\d$/.test(s) ? s : null;
    if (base === 'xs:dateTime') return /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?$/.test(s) ? s : null;
    return base === 'xs:string' ? s : null;
  }
  function generate(M, opts = {}) {
    const phys = opts.names === 'physical', taken = new Set(), nm = new Map(), cols = new Map(), on = (k, d) => (opts[k] === undefined ? d : opts[k] !== false);
    const encoding = opts.encoding === undefined || opts.encoding === '' ? 'UTF-8' : /^[A-Za-z][A-Za-z0-9._-]{0,40}$/.test(opts.encoding) ? opts.encoding : bad('the encoding name is not valid');
    const standalone = oneOf(opts.standalone, ['', 'yes', 'no'], 'standalone'), compositor = oneOf(opts.compositor, ['sequence', 'choice', 'all'], 'the group type');
    const form = (v, d, what) => (v === undefined ? d : ['qualified', 'unqualified', ''].includes(v) ? v : bad(`${what} must be qualified, unqualified or empty`)), elForm = form(opts.elementFormDefault, 'qualified', 'elementFormDefault'), atForm = form(opts.attributeFormDefault, '', 'attributeFormDefault');
    const tns = uri(opts.targetNamespace, 'the target namespace'), dns = uri(opts.defaultNamespace, 'the default namespace'), used = new Set(['xs']);
    const spaces = (opts.namespaces || []).filter(n => n && (n.prefix || n.uri)).map(n => { const p = prefixOf(n.prefix), u = uri(n.uri, 'a namespace location'); if (!u) bad(`namespace ${p} has no location`); if (used.has(p)) bad(`namespace prefix ${p} is used twice`); used.add(p); return { p, u }; });
    let tp = 'tns'; for (let i = 1; used.has(tp); i++) tp = 'tns' + i;
    const Q = tns ? tp + ':' : '', elQ = tns && elForm === 'qualified' ? tp + ':' : ''; // a type or key name must say where it lives once the schema has a target namespace; so must a path to a qualified element
    const only = Array.isArray(opts.entities) ? new Set(opts.entities) : null, ents = M.e.filter(e => !only || only.has(e.id));
    const shown = (e, a) => (a.pk ? on('pk', true) : a.fk ? on('fk', true) : true), colsOf = e => e.a.filter(a => shown(e, a));
    for (const e of ents) { const n = unique(ncname(phys ? DDL.tname(e) : e.n), taken); nm.set(e.id, n); const t2 = new Set(); cols.set(e.id, new Map(colsOf(e).map(a => [a.id, unique(ncname(phys ? DDL.cname(a) : a.n), t2)]))); }
    const root = ncname(opts.root || M.name || 'Model'), docs = on('docs', true);
    const typeNames = new Map(); const tt = new Set([root.toLowerCase()]); for (const e of ents) typeNames.set(e.id, unique(nm.get(e.id) + 'Type', tt));
    const keyName = new Map(); const kt = new Set(); for (const e of ents) if (e.a.some(a => a.pk) && e.a.filter(a => a.pk).every(a => shown(e, a))) keyName.set(e.id, unique('pk_' + nm.get(e.id), kt));
    const c = opts.comment && String(opts.comment.text || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim(), kind = c ? oneOf(opts.comment.kind, ['xml', 'documentation', 'appinfo'], 'the comment type') : 'documentation';
    const note = `Generated by Archos DataLabs${M.name ? ` from ${M.name}` : ''}. One element per entity; keys and key references follow the primary and foreign keys.`;
    const out = [`<?xml version="1.0" encoding="${encoding}"${standalone ? ` standalone="${standalone}"` : ''}?>`];
    if (c && kind === 'xml') out.push(`<!-- ${c.replace(/-(?=-)/g, '- ').replace(/-$/, '- ').trimEnd()} -->`);
    out.push(`<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"${dns ? ` xmlns="${x(dns)}"` : ''}${tns ? ` targetNamespace="${x(tns)}" xmlns:${tp}="${x(tns)}"` : ''}${spaces.map(n => ` xmlns:${n.p}="${x(n.u)}"`).join('')}${elForm ? ` elementFormDefault="${elForm}"` : ''}${atForm ? ` attributeFormDefault="${atForm}"` : ''}>`);
    if (!c || kind !== 'xml') out.push(`  <xs:annotation><xs:${kind === 'appinfo' ? 'appinfo' : 'documentation'}>${x(c || note)}</xs:${kind === 'appinfo' ? 'appinfo' : 'documentation'}></xs:annotation>`);
    out.push(`  <xs:element name="${x(root)}">`, '    <xs:complexType><xs:sequence>');
    for (const e of ents) out.push(`      <xs:element name="${x(nm.get(e.id))}" type="${x(Q + typeNames.get(e.id))}" minOccurs="0" maxOccurs="unbounded"/>`);
    out.push('    </xs:sequence></xs:complexType>');
    for (const e of ents) { const pks = e.a.filter(a => a.pk); if (keyName.has(e.id)) out.push(`    <xs:key name="${x(keyName.get(e.id))}"><xs:selector xpath="${x(elQ + nm.get(e.id))}"/>${pks.map(a => `<xs:field xpath="${x(elQ + cols.get(e.id).get(a.id))}"/>`).join('')}</xs:key>`); }
    const refs = new Set();
    for (const r of M.r) { // a keyref per relationship that put columns into the child
      const child = MD_ent(M, r.c), parent = MD_ent(M, r.p), fks = child && ents.includes(child) && MD.fkCols(child, r.id); if (!fks || !fks.length || !keyName.has(r.p)) continue;
      const pks = parent.a.filter(a => a.pk), ordered = pks.map(k => fks.find(a => MD.linkOf(a, r.id).ref === k.id)).filter(Boolean); if (ordered.length !== pks.length || ordered.some(a => !cols.get(r.c).has(a.id))) continue;
      out.push(`    <xs:keyref name="${x(unique('fk_' + nm.get(r.c) + '_' + nm.get(r.p), refs))}" refer="${x(Q + keyName.get(r.p))}"><xs:selector xpath="${x(elQ + nm.get(r.c))}"/>${ordered.map(a => `<xs:field xpath="${x(elQ + cols.get(r.c).get(a.id))}"/>`).join('')}</xs:keyref>`);
    }
    out.push('  </xs:element>');
    for (const e of ents) {
      out.push(`  <xs:complexType name="${x(typeNames.get(e.id))}">`); if (e.d && docs) out.push('    ' + doc(e.d)); out.push(`    <xs:${compositor}>`);
      for (const a of colsOf(e)) {
        const s = simple(MD.type(M, a), on('length', true)), nullable = isNullable(M, a);
        const dv = on('defaults', false) && a.def !== undefined ? xsDefault(a.def, s.base, s.facets) : null;
        const attrs = `${!nullable || !on('minOccursNull', true) ? '' : ' minOccurs="0"'}${nullable && on('nillable', false) ? ' nillable="true"' : ''}${dv !== null ? ` default="${x(dv)}"` : ''}`, ad = a.d && docs ? doc(a.d) : '';
        out.push(s.inline || ad ? `      <xs:element name="${x(cols.get(e.id).get(a.id))}"${attrs}>${ad}${s.inline || `<xs:simpleType><xs:restriction base="${s.type}"/></xs:simpleType>`}</xs:element>` : `      <xs:element name="${x(cols.get(e.id).get(a.id))}" type="${s.type}"${attrs}/>`);
      }
      out.push(`    </xs:${compositor}>`, '  </xs:complexType>');
    }
    out.push('</xs:schema>'); return out.join('\n') + '\n';
  }
  const MD_ent = (M, id) => M.e.find(e => e.id === id);
  // May this column be empty? A foreign key follows its relationship's optionality; else a key, Not Null or a Not Null domain says no.
  function isNullable(M, a) { return MD.fkNul(a) !== undefined ? MD.fkNul(a) : !(a.pk || a.nn || (a.fk && MD.fkLinks(a).some(l => !((M.r.find(r => r.id === l.rel) || {}).opt))) || (MD.domainOf && MD.domainOf(M, a) && MD.domainOf(M, a).nn)); }
  // Document Type Definition (Exchange > Import/Export > Export File > XML File > DTD). The layout (CRLF lines): a root element named after the model that holds any number of
  // entity elements, one element per entity listing its attributes in order, and one text element per attribute named `Entity.Attribute-Name` (spaces become hyphens); `?` after an attribute that may be empty.
  // Views are not written. Names that are not valid XML names have their other characters replaced by `_`, a repeated name gets `_2`, an entity without attributes (or a model without entities) is EMPTY,
  // the comment line names this application, the file is the logical model's (physical names are not used).
  function dtd(M) {
    const nm = s => String(s).trim().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}._-]/gu, '_').replace(/^[^\p{L}_]/u, '_$&') || '_', taken = new Set(), once = n => { let u = n, i = 2; while (taken.has(u.toLowerCase())) u = `${n}_${i++}`; taken.add(u.toLowerCase()); return u; };
    const root = once(nm(M.name || 'Logical')), ents = M.e.map(e => ({ n: once(nm(e.n)), e })), out = [];
    const group = (name, items, tail) => out.push(`<!ELEMENT ${name}`, items.length ? `   (${items.map((x, i) => (i ? `   ${tail}` : '') + x).join('\r\n')}` : '   EMPTY', ...(items.length ? [`)${tail === '|' ? '*' : ''} >`] : []));
    out.push("<?xml version='1.0' ?>", '<!-- Schema DTD extracted from an Archos DataLabs model -->');
    if (ents.length) group(root, ents.map(x => x.n), '|'); else out.push(`<!ELEMENT ${root} EMPTY >`);
    for (const { n, e } of ents) {
      const t = new Set(), cols = e.a.map(a => ({ n: `${n}.${(() => { let c = nm(a.n), u = c, i = 2; while (t.has(u.toLowerCase())) u = `${c}_${i++}`; t.add(u.toLowerCase()); return u; })()}`, a }));
      if (cols.length) group(n, cols.map(c => c.n + (isNullable(M, c.a) ? '?' : '')), ','); else out.push(`<!ELEMENT ${n} EMPTY >`);
      for (const c of cols) taken.add(c.n.toLowerCase()), out.push(`<!ELEMENT ${c.n}`, '   (#PCDATA) >');
    }
    return out.join('\r\n') + '\r\n';
  }
  return { generate, dtd, xsType, ncname };
})();
if (typeof module !== 'undefined') module.exports = XSD;
