// Export RDF (Turtle): the logical model as an RDF / OWL / SHACL ontology in Turtle. Pure: RDF.turtle(M, opts) -> the text.
// The shape follows test/golden/RDF_m3_logical.ttl (for the model of test/golden/rdf-model.sql) and its SKOS variant: CRLF lines, a comment header, eight prefixes, :Ontology, a vocabulary block,
// then one block per entity (its attributes, its primary key, its alternate keys), then one block per relationship.
// The file records no NOT NULL vs NULL and no identifying / mandatory marks, and this does not add them. Everything typed (names, definitions, the Base IRI) is escaped or validated: it ends up in the file.
// A data type outside the five mapped (INTEGER/INT, VARCHAR, DATE, DECIMAL and BIT) has NO rdfs:range; a single primary key column of such a type has no owl:Restriction;
// a name that is not plain letters, digits and _ is percent-encoded in the IRI and a repeated IRI gets _2, _3; a composite alternate key gets one sh:property per column and the message
// "Alternate key: A + B must be unique when all present." as the composite primary key does; a relationship with several foreign key columns, a non-specific (many to many) relationship and a relationship of two
// entities that already own the same IRI are written as the simple case or left out as said at each place; the default Base IRI is example.org.
const RDF = (() => {
  const node = typeof require === 'function';
  const MD = node ? require('./model.js') : { type, fkLinks };
  const NL = '\r\n', RULE = '#'.repeat(65);
  const DEFAULT_BASE = 'https://example.org/semanticmodel/'; // a model's own IRIs do not belong in someone else's namespace
  const XSD = { INTEGER: 'integer', INT: 'integer', VARCHAR: 'string', DATE: 'date', DECIMAL: 'decimal', BIT: 'boolean' }; // the mapped ranges
  const range = t => XSD[String(t || '').trim().toUpperCase().replace(/\s*\(.*$/, '')];
  // A Turtle string: backslash, quote and control characters escaped, so no text ends the literal.
  const lit = s => '"' + String(s).replace(/[\\"\u0000-\u001f\u007f]/g, c => ({ '\\': '\\\\', '"': '\\"', '\n': '\\n', '\r': '\\r', '\t': '\\t', '\b': '\\b', '\f': '\\f' }[c] || '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))) + '"';
  // A prefixed-name local part: every character that is not a letter, digit or _ becomes %XX (UTF-8), which Turtle allows and which cannot be confused with another name.
  const enc = s => String(s).replace(/[^A-Za-z0-9_]/gu, ch => [...new TextEncoder().encode(ch)].map(b => '%' + b.toString(16).toUpperCase().padStart(2, '0')).join(''));
  // The base IRI sits between < and >: a scheme, then none of the characters an IRI reference may not hold.
  const baseOk = b => typeof b === 'string' && b.length <= 2000 && /^[A-Za-z][A-Za-z0-9+.-]*:[^\u0000- <>"{}|^`\\\u007f]*$/.test(b);
  const stamp = d => d.toISOString().replace(/\.\d+Z$/, 'Z');
  // The SHACL check that a key is unique: the same text for a primary and an alternate key.
  const sparql = (cls, props) => {
    const v = props.map((_, i) => `?v${i}`), pad = n => ' '.repeat(n), bind = n => props.map((p, i) => `${i ? pad(n) : ''}:${p} ?v${i}`).join(` ;${NL}`);
    return [`        sh:select '''SELECT ?this WHERE {`, `      { SELECT ${v.join(' ')} (COUNT(DISTINCT ?s) AS ?c)`, `        WHERE {`, `          ?s a :${cls} ;`, `             ${bind(13)} .`, `        }`,
      `        GROUP BY ${v.join(' ')} HAVING (?c > 1)`, `      }`, `      ?this a :${cls} ;`, `            ${bind(12)} .`, `    }''' ;`].join(NL);
  };

  function turtle(M, opts = {}) {
    const base = opts.base === undefined ? DEFAULT_BASE : opts.base; if (!baseOk(base)) throw new Error('The Base IRI is not a valid IRI.');
    const skos = opts.skos === true, now = opts.now instanceof Date && !Number.isNaN(+opts.now) ? opts.now : new Date();
    const used = new Set(), uniq = n => { let u = n, i = 2; while (used.has(u)) u = `${n}_${i++}`; used.add(u); return u; };
    const ents = M.e.map(e => ({ e, c: uniq(enc(e.n)) })), byId = new Map(ents.map(x => [x.e.id, x]));
    const out = [], P = (...l) => out.push(...l), blank = () => out.push('');
    const desc = d => (d ? [`dcterms:description ${'"""' + lit(d).slice(1, -1) + '"""'}`] : []), term = skos ? [':externalTermLinkMissing true'] : []; // (the SKOS box adds the flag to every entity and attribute individual)
    const stmt = (head, props) => [`${head} ;`, ...props.map((p, i) => `    ${p} ${i === props.length - 1 ? '.' : ';'}`)];
    P('# RDF Turtle export from Archos DataLabs', '# Model: Logical', '');
    for (const [p, u] of [['rdf', 'http://www.w3.org/1999/02/22-rdf-syntax-ns#'], ['rdfs', 'http://www.w3.org/2000/01/rdf-schema#'], ['owl', 'http://www.w3.org/2002/07/owl#'], ['xsd', 'http://www.w3.org/2001/XMLSchema#'], ['dcterms', 'http://purl.org/dc/terms/'], ['skos', 'http://www.w3.org/2004/02/skos/core#'], ['sh', 'http://www.w3.org/ns/shacl#']]) P(`@prefix ${p}: <${u}> .`);
    P(`@prefix : <${base}> .`, '', ':Ontology a owl:Ontology ;', '    dcterms:title "Logical" ;', `    dcterms:created "${stamp(now)}"^^xsd:dateTime .`, '', RULE, '# Custom Vocabulary', RULE, '');
    P(':hasPhysicalName a owl:AnnotationProperty .', ':hasRoleName a owl:AnnotationProperty .', ':hasNotes a owl:AnnotationProperty .', ':sourceAttribute a owl:AnnotationProperty .', ':hasDiscriminator a owl:AnnotationProperty .', ':businessTerm a owl:AnnotationProperty .',
      ':externalTermLinkMissing a owl:DatatypeProperty ;', '    rdfs:range xsd:boolean .', ':Attribute a owl:Class .', ':keyType a owl:AnnotationProperty .', ':PrimaryKey a owl:Class .', ':AlternateKey a owl:Class .', '');
    if (skos) P(RULE, '# SKOS Concept Schemes (one per Business Glossary)', RULE, '', ':EnterpriseGlossary a skos:ConceptScheme ;', '    skos:prefLabel "Enterprise Glossary" .', ''); // no real glossary terms: only the scheme
    let seq = 0; // the identifier of an attribute is its number in the model, foreign key columns counted
    ents.forEach(({ e, c }, ei) => {
      P(`# Entity: ${String(e.n).replace(/[\r\n]+/g, ' ')}`);
      P(...stmt(`:${c} a owl:Class`, [`rdfs:label ${lit(e.n)}`, `dcterms:identifier "${ei + 1}"`, ...desc(e.d), ...term]), '');
      const prop = new Map();
      for (const a of e.a) {
        seq++; if (a.fk && !a.pk) continue; // a foreign key column that is not part of the primary key has neither an individual nor a property
        const ind = uniq(`Attribute_${enc(e.n)}_${enc(a.n)}`), pr = uniq(`${c}_${enc(a.n)}`), rg = range(MD.type(M, a)); prop.set(a.id, pr);
        P(...stmt(`:${ind} a :Attribute`, [`rdfs:label ${lit(a.n)}`, `dcterms:identifier "${seq}"`, ...desc(a.d), ...term]), '');
        P(`:${pr} a owl:DatatypeProperty ;`, `    rdfs:label ${lit(a.n)} ;`, `    rdfs:domain :${c} ;`, ...(rg ? [`    rdfs:range xsd:${rg} ;`] : []), `    :sourceAttribute :${ind} .`, '');
      }
      const pk = e.a.filter(a => a.pk && prop.has(a.id));
      if (pk.length) {
        if (pk.length === 1 && range(MD.type(M, pk[0]))) P(`:${c} rdfs:subClassOf [`, '    a owl:Restriction ;', `    owl:onProperty :${prop.get(pk[0].id)} ;`, '    owl:qualifiedCardinality "1"^^xsd:nonNegativeInteger ;', `    owl:onDataRange xsd:${range(MD.type(M, pk[0]))}`, '] .', '');
        P(`:${uniq(c + '_PK')} a sh:NodeShape ;`, `    sh:targetClass :${c} ;`, ...pk.flatMap(a => ['    sh:property [', `        sh:path :${prop.get(a.id)} ;`, '        sh:minCount 1 ;', '        sh:maxCount 1 ;', '    ] ;']), '    :keyType :PrimaryKey ;',
          `    sh:message ${lit(`Primary key: ${pk.map(a => a.n).join(' + ')} must be unique per record.`)} ;`, '    sh:sparql [', sparql(c, pk.map(a => prop.get(a.id))), '    ] .', '');
      }
      (e.ak || []).forEach((k, i) => {
        const cols = (k.cols || []).map(id => e.a.find(a => a.id === id)).filter(a => a && prop.has(a.id)); if (!cols.length) return;
        const nm = k.n || `AK${i + 1}`;
        P(`:${uniq(`${c}_${enc(nm)}`)} a sh:NodeShape ;`, `    sh:targetClass :${c} ;`, `    dcterms:identifier ${lit(nm)} ;`, '    :keyType :AlternateKey ;', ...cols.flatMap(a => ['    sh:property [', `        sh:path :${prop.get(a.id)} ;`, '        sh:minCount 1 ;', '    ] ;']),
          `    sh:message ${lit(`Alternate key: ${cols.map(a => a.n).join(' + ')} must be unique when all present.`)} ;`, '    sh:sparql [', sparql(c, cols.map(a => prop.get(a.id))), '    ] .', '');
      });
    });
    for (const r of M.r) {
      const p = byId.get(r.p), ch = byId.get(r.c); if (!p || !ch || r.card === 'N:M') continue; // (a non-specific relationship is left out)
      const rel = uniq(`${p.c}_relatesTo_${ch.c}`), inv = uniq(`${rel}_inverse`), roles = ch.e.a.filter(a => MD.fkLinks(a).some(l => l.rel === r.id)).map(a => (MD.fkLinks(a).find(l => l.rel === r.id) || {}).role).filter(Boolean);
      const role = roles.length === 1 ? roles[0] : null; // the role name of a single foreign key column (several columns: none written)
      P(`:${rel} a owl:ObjectProperty ;`, ...(role ? [`    rdfs:label ${lit(role)} ;`] : []), `    rdfs:domain :${p.c} ;`, `    rdfs:range :${ch.c}` + (role ? ' ;' : ' .'), ...(role ? [`    :hasRoleName ${lit(role)} .`] : []), '');
      P(`:${inv} a owl:ObjectProperty ;`, `    owl:inverseOf :${rel} ;`, `    rdfs:domain :${ch.c} ;`, `    rdfs:range :${p.c} .`, '');
      P(`:${ch.c} rdfs:subClassOf [`, '    a owl:Restriction ;', `    owl:onProperty :${inv} ;`, '    owl:maxQualifiedCardinality "1"^^xsd:nonNegativeInteger ;', `    owl:onClass :${p.c}`, '] .', '');
    }
    return out.join(NL) + NL;
  }
  return { turtle, DEFAULT_BASE, baseOk, enc, lit, range };
})();
if (typeof module !== 'undefined') module.exports = RDF;
