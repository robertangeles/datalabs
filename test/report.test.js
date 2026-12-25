// run: node test/report.test.js — reports and diagrams are pure functions of the model.
const assert = require('assert');
const RP = require('../report.js'), DG = require('../diagram.js'), m = require('../model.js');
const { sample, clone, att, find } = require('./fixtures');

const M = sample();
M.name = 'Shop <b>model</b>'; find(M, 'cust').d = 'Buyers <script>alert(1)</script>\nsecond line';
M.domains = [{ id: 'dm', n: 'Email', t: 'VARCHAR(120)', nn: true, d: 'Address & more' }]; att(M, 'cust', 'Email').dom = 'dm';
M.glossary = [{ id: 'g1', term: 'Customer', abbr: 'cust', def: 'Someone <i>who</i> buys' }];
M.diagrams = [{ id: 'sales', n: 'Sales "area"', objs: [{ id: 'cust', x: 10, y: 10 }, { id: 'ord', x: 300, y: 10 }] }];
M.r.find(r => r.p === 'cust' && r.c === 'ord').d = 'Placed by';
find(M, 'ord').pn = 'customer_order'; // the physical name is only shown when it differs from the logical one
assert.strictEqual(RP.mdy(new Date(2026, 10, 9)), '11/09/2026', 'MM/DD/YYYY'); assert.strictEqual(m.validate(M), null);

const html = RP.buildReport(M, { phys: false, date: '2026-01-02' });
// escaping: nothing from the model can become markup
assert.ok(!/<script/i.test(html), 'no script element anywhere (model text is escaped)');
assert.ok(html.includes('Buyers &#60;script&#62;alert(1)&#60;/script&#62;'), 'description is present, escaped');
assert.ok(html.includes('Shop &#60;b&#62;model&#60;/b&#62;'), 'title is escaped');
assert.ok(!html.includes('<b>model</b>') && !html.includes('<i>who</i>') && !html.includes('<script>alert'), 'no raw markup from the model');
assert.ok(html.includes('second line') && html.includes('<br>'), 'line breaks in descriptions are preserved');
assert.ok(/Content-Security-Policy[^>]*default-src 'none'/.test(html) && !/src="http|href="http/.test(html), 'forbids and uses no external resources');
// content
for (const frag of ['Customer Order', 'customer_order', 'Entities (', 'Relationships (7)', 'Views (1)', 'Domains (1)', 'Glossary (1)', 'Placed by', 'Email', 'VARCHAR(120)', 'NOT NULL', 'Main diagram', 'Sales &#34;area&#34;', '2026-01-02', 'Login address (it&#39;s unique)'.replace('&#39;', "'")])
  assert.ok(html.includes(frag) || html.includes(frag.replace(/"/g, '&#34;')), 'report is missing: ' + frag);
assert.strictEqual((html.match(/<section id="e-/g) || []).length, M.e.length, 'one section per entity');
assert.strictEqual((html.match(/<svg /g) || []).length, 2, 'main diagram + one subject area');
assert.ok(html.includes('1 column(s)') , 'domain usage counted');
// the subject-area diagram shows only its objects
const sales = DG.standalone({ M, dg: M.diagrams[0], phys: false, target: 'postgres' });
assert.strictEqual((sales.match(/data-e=/g) || []).length, 2); assert.strictEqual((sales.match(/data-r=/g) || []).length, 1, 'only relationships between shown entities');
// deterministic
assert.strictEqual(RP.buildReport(M, { phys: false, date: '2026-01-02' }), html);
assert.notStrictEqual(RP.buildReport(M, { phys: true }).length, 0);

// ---- DG: positions per diagram, visibility, bounds
{
  const X = sample(); X.diagrams = [{ id: 'd', n: 'D', objs: [{ id: 'cust', x: 500, y: 500 }] }];
  const mainCtx = { M: X, dg: null, phys: false, target: 'postgres' }, dCtx = { ...mainCtx, dg: X.diagrams[0] };
  assert.strictEqual(DG.entities(mainCtx).length, X.e.length); assert.strictEqual(DG.entities(dCtx).length, 1);
  assert.strictEqual(DG.posRef(X, null, X.e[0]), X.e[0], 'main diagram positions live on the entity'); assert.strictEqual(DG.posRef(X, X.diagrams[0], find(X, 'cust')), X.diagrams[0].objs[0]);
  assert.strictEqual(DG.posRef(X, X.diagrams[0], find(X, 'prod')), undefined, 'not shown in this diagram');
  assert.deepStrictEqual(DG.bounds(dCtx), { x0: 500, y0: 500, x1: 500 + DG.wOf(dCtx, find(X, 'cust')) + 40, y1: 500 + DG.H(find(X, 'cust')) });
  X.diagrams[0].objs[0].x = 700; assert.strictEqual(DG.bounds(dCtx).x0, 700); assert.notStrictEqual(find(X, 'cust').x, 700, 'moving it in the sub-diagram leaves the main diagram alone');
  assert.strictEqual(DG.bounds({ ...dCtx, dg: { objs: [] } }), null);
  assert.ok(/empty/.test(DG.standalone({ ...dCtx, dg: { objs: [] } })));
  // box width follows content (never narrower than the base width); a longer name or type widens the box and the lines meet its border
  const short = { id: 's', n: 'A', x: 0, y: 0, a: [{ id: 's1', n: 'id', t: 'INTEGER', pk: true }] }, longE = { id: 'l', n: 'A very long entity name indeed', x: 0, y: 0, a: [{ id: 'l1', n: 'an_extremely_long_column_name_for_testing', t: 'VARCHAR(255)', pk: false }] };
  const WM = { e: [short, longE], r: [] }, wc = { M: WM, dg: null, phys: false, target: 'postgres' };
  assert.strictEqual(DG.wOf(wc, short), DG.W, 'short content keeps the base width'); assert.ok(DG.wOf(wc, longE) > DG.W + 100 && DG.wOf(wc, longE) % 10 === 0, 'long content widens the box in steps of 10');
  assert.ok(DG.render(wc).includes(`width="${DG.wOf(wc, longE)}"`));
  const [ex] = DG.edge(wc, longE, { x: 0, y: 0 }, short, { x: 1000, y: 0 }); assert.strictEqual(ex, DG.wOf(wc, longE), 'a line leaves the right border of a wide box');
  // a view is in both the logical and the physical diagram unless it is Physical Only / Logical Only
  assert.strictEqual(DG.views({ ...mainCtx, phys: false }).length, X.views.length); assert.strictEqual(DG.views({ ...mainCtx, phys: false, M: { ...X, views: X.views.map(v => ({ ...v, po: true })) } }).length, 0); assert.strictEqual(DG.views({ ...mainCtx, phys: true }).length, X.views.length);
  // physical rendering uses physical names/types, logical uses logical
  find(X, 'ord').pn = 'customer_order'; // default physical name now equals the logical one, so give it an explicit one
  assert.ok(DG.render({ ...mainCtx, phys: false }).includes('Customer Order') && DG.render({ ...mainCtx, phys: true }).includes('customer_order'));
  // hostile text is escaped in the drawing as well
  const Y = sample(); find(Y, 'cust').n = '<img onerror=alert(1)>'; assert.ok(!DG.render({ M: Y, dg: null, phys: false, target: 'postgres' }).includes('<img'));
}
// the conceptual model comes first when there is one, and its text is escaped
{
  const m = require('../model.js'), R = require('../report.js'), { sample } = require('./fixtures');
  const M = sample(); m.genConcepts(M); M.crels[0].v1 = 'places <b>x</b>'; M.concepts[0].d = '<script>1</script>';
  const html = R.buildReport(M, {});
  assert.ok(html.indexOf('id="conceptual"') > 0 && html.indexOf('id="conceptual"') < html.indexOf('id="diagrams"'), 'conceptual section precedes the diagrams');
  assert.ok(!html.includes('<b>x</b>') && !html.includes('<script>1'), 'concept text is escaped'); assert.ok(html.includes('Conceptual model (9 concepts)'));
  assert.ok(!R.buildReport(sample(), {}).includes('id="conceptual"'), 'no conceptual section without concepts');
}
console.log('report ok');
// ---- Generate Reports: the HTML site, the RTF document, the selection and the formatting options
{
  const RP2 = require('../report.js');
  const S = sample(); S.name = 'Shop <i>x</i>'; find(S, 'cust').note = 'Remember <b>bold</b> and <script>alert(1)</script>'; find(S, 'cust').d = 'Buyers <u>here</u>';
  S.attach = [{ id: 'own', n: 'Owner Name', t: 'text' }]; find(S, 'cust').att = { own: 'Jane Doe' }; find(S, 'cust').sec = { cls: 'confidential', pii: true, law: ['GDPR'] }; find(S, 'cust').gr = [{ id: 'g1', to: 'analyst', priv: ['SELECT'] }];
  S.diagrams = [{ id: 'sales', n: 'Sales', objs: [{ id: 'cust', x: 0, y: 0 }, { id: 'ord', x: 300, y: 0 }] }]; S.bdo = [{ id: 'b1', n: 'Customer BDO', d: 'whole customer', root: 'cust', ents: ['cust', 'ord'] }];
  const all = { ...RP2.reportDefaults(S), props: RP2.ALL_PROPS, objs: null, info: { project: 'Shop', author: 'Ann', company: 'Acme', copyright: '2026', version: '1.0' } };
  // defaults: HTML, every property box unticked, the title page on, quality 75 and zoom 100, preserve formatting, a break after each section
  const d = RP2.reportDefaults(S); assert.deepStrictEqual([d.format, d.props, d.titlePage, d.images.zoom, d.images.quality, d.images.type, d.fmt, d.ownerInTree, d.open, d.info.project, d.info.copyright], ['html', [], true, 100, 75, 'jpg', { def: 'preserve', note: 'preserve' }, false, true, 'Shop <i>x</i>', String(new Date().getFullYear())]);
  assert.deepStrictEqual(RP2.reportDefaults(S, ['cust']).objs, ['e:cust'], 'the entities selected on the diagram are ticked');
  assert.strictEqual(RP2.buildDoc(S, d).sections.length, 0, 'nothing ticked, nothing reported');

  const files = RP2.buildSite(S, all), by = Object.fromEntries(files.map(f => [f.path, f.text]));
  for (const f of ['index.htm', 'top.htm', 'tree.htm', 'title.htm', 'diagram.htm', 'Content/Model.htm', 'Content/Tbl_cust.htm', 'Content/Tbl_cust_Attr.htm', 'Content/Submodel_sales.htm', 'Content/BDO_b1.htm', 'Content/View_v1.htm']) assert.ok(by[f], 'missing ' + f);
  assert.strictEqual(files.filter(f => /^Content\/Tbl_[^_]+\.htm$/.test(f.path)).length, S.e.length, 'one page per entity');
  assert.ok(/<frameset rows="70,\*"[\s\S]*<frame src="top\.htm"[\s\S]*<frameset cols="220,\*"><frame src="tree\.htm"[\s\S]*<frame src="title\.htm"/.test(by['index.htm']), 'a frameset: header 70px, tree 220px, page');
  assert.ok(Object.values(by).every(t => !/<script/i.test(t) && !/src="https?:|href="javascript:/i.test(t)), 'no scripts, no external loads');
  assert.ok(files.every(f => /^[\w-][\w.-]*(\/[\w][\w.-]*)?$/.test(f.path)), 'plain relative file names');
  const page = by['Content/Tbl_cust.htm'];
  // the section titles and table columns of an entity page, in order
  const order = ['Customer</h2>', 'Customer Attributes</h2>', 'Customer Keys</h2>', 'Customer Relationships</h2>', 'Customer Object Permissions</h2>', 'Customer Security Types</h2>', 'Customer Bound Custom Properties</h2>'].map(t => page.indexOf(t));
  assert.ok(order.every(i => i > 0) && order.every((i, k) => !k || i > order[k - 1]), 'sections in order: ' + order);
  for (const col of ['Attribute/Logical Rolename', 'Domain', 'Datatype', 'NULL', 'Definition', 'Key Name', 'Key Type', 'Keys', 'Entity Name', 'Cardinality', 'VerbPhrase', 'InversePhrase', 'Foreign Keys', 'Name', 'Current Value']) assert.ok(page.includes(`<th>${col}</th>`), col);
  for (const l of ['EntityType', 'Logical Entity Name', 'Default Table Name', 'Logical Only', 'Owner', 'Definition', 'Note']) assert.ok(page.includes(`<th>${l}</th>`), l);
  assert.ok(page.includes('Jane Doe') && page.includes('Owner Name') && page.includes('GDPR') && page.includes('analyst'), 'custom properties, security and permissions are in the report');
  assert.ok(by['Content/Tbl_cust_Attr.htm'].includes('Customer Attribute Details'), 'the attribute page');
  // The four mapping sections come after Find Usages on an attribute page, and a physical page has PreSQL / PostSQL
  { const T = JSON.parse(JSON.stringify(S)); const aid = find(T, 'cust').a[0].id; T.systems = [{ id: 's1', n: 'Crm', kind: 'database', tables: [{ n: 'cust_src', cols: ['id'] }] }];
    T.flows = [{ id: 'f1', from: { s: 's1', t: 'cust_src', c: 'id' }, to: { e: 'cust', a: aid }, rule: 'UPPER(id)', d: 'upper case' }, { id: 'f2', from: { e: 'cust', a: aid }, to: { s: 's1', t: 'cust_src', c: 'id' }, lv: 'secondary' }]; T.pp = { pre: 'SELECT 1', post: 'SELECT 2' };
    const bt = Object.fromEntries(RP2.buildSite(T, all).map(f => [f.path, f.text])), at = bt['Content/Tbl_cust_Attr.htm'];
    const pos = ['Find Usages', 'Direct Source Mappings', 'Secondary Source Mappings', 'Direct Target Mappings', 'Secondary Target Mappings'].map(h => at.indexOf(h));
    assert.ok(pos.every(i => i > 0) && pos.every((i, k) => !k || i > pos[k - 1]), 'the four mapping sections follow Find Usages: ' + pos); assert.ok(/Crm · cust_src\.id[\s\S]*UPPER\(id\)[\s\S]*upper case/.test(at.slice(pos[1], pos[2])), 'a direct source row: columns, logic, description');
    assert.ok(/Crm · cust_src\.id/.test(at.slice(pos[4])), 'the secondary target'); const mp = bt['Content/Model.htm']; assert.ok(/<th>Name<\/th>\s*<td>Logical<\/td>/.test(mp) || mp.includes('>Logical<'), 'the logical Name is Logical'); assert.ok(mp.includes('PreSQL') && mp.includes('SELECT 1') && mp.includes('PostSQL') && mp.includes('SELECT 2'), 'PreSQL and PostSQL rows');
  }
  assert.ok(by['Content/Tbl_cust_Attr.htm'].includes('<th>Base Entity</th>') && by['Content/Tbl_cust_Attr.htm'].includes('<th>ColumnName</th>'));
  assert.ok(by['tree.htm'].includes('href="Content/Tbl_cust.htm"') && by['title.htm'].includes('Author Name :') && by['title.htm'].includes('Ann'), 'tree and title page');
  // the entity Note is in the report; Preserve keeps a small tag set, Wrap shows the text as typed; scripts never run
  assert.ok(page.includes('Remember <b>bold</b>') && page.includes('Buyers <u>here</u>') && !page.includes('<script>') && page.includes('&#60;script&#62;alert(1)'), 'preserve formatting');
  const wrapped = RP2.buildSite(S, { ...all, fmt: { def: 'wrap', note: 'wrap' } }).find(f => f.path === 'Content/Tbl_cust.htm').text;
  assert.ok(wrapped.includes('Remember &#60;b&#62;bold&#60;/b&#62;') && wrapped.includes('Buyers &#60;u&#62;here&#60;/u&#62;'), 'wrap text');
  assert.strictEqual(RP2.richHtml('<b>x', 'preserve'), '<b>x</b>', 'an unclosed tag is closed'); assert.strictEqual(RP2.richHtml('<a href="javascript:alert(1)">x</a>', 'preserve'), '<a>x</a>'); assert.strictEqual(RP2.richHtml('<a href="https://e.com/?a=1&b=2">x</a>', 'preserve'), '<a href="https://e.com/?a=1&#38;b=2">x</a>'); assert.strictEqual(RP2.richHtml('<img src=x onerror=alert(1)>', 'preserve'), '&#60;img src=x onerror=alert(1)&#62;');
  // a link with no scheme never points at another host; browsers read \ as / and ignore tabs, newlines and leading control characters
  const link = h => RP2.richHtml(`<a href="${h}">x</a>`, 'preserve');
  for (const h of ['//host', ' //host/p', '\\\\host', '/\\host', '\\/host', '///host', '/\t/host', '/\n/host', '\x01//host', '\x01 //host']) assert.strictEqual(link(h), '<a>x</a>', JSON.stringify(h));
  for (const h of ['http://e.com/', 'https://e.com//a', 'mailto:a@e.com', 'page.htm', '/page.htm', './a//b', '../a.htm#top', '#top', '?q=1']) assert.strictEqual(link(h), `<a href="${h}">x</a>`, h);
  // selection: only the ticked objects and properties
  const one = RP2.buildSite(S, { ...RP2.reportDefaults(S, ['cust']), props: ['e.entityName', 'a.summary'] }), onePaths = one.map(f => f.path);
  assert.ok(onePaths.includes('Content/Tbl_cust.htm') && !onePaths.some(p => /Tbl_ord/.test(p)) && !onePaths.some(p => /_Attr/.test(p)), 'one entity, no attribute page without attribute detail properties');
  const t1 = one.find(f => f.path === 'Content/Tbl_cust.htm').text; assert.ok(t1.includes('Customer Attributes') && !t1.includes('Customer Keys') && !t1.includes('Jane Doe') && !t1.includes('<th>Note</th>'));
  // the owner in the tree
  find(S, 'cust').sc = 'sales'; assert.ok(RP2.buildSite(S, { ...all, ownerInTree: true }).find(f => f.path === 'tree.htm').text.includes('>sales.Customer<') && RP2.buildSite(S, all).find(f => f.path === 'tree.htm').text.includes('>Customer<'));
  // logo and links: only safe ones
  const top = RP2.buildSite(S, { ...all, logo: { name: 'logo.png', b64: 'AAAA' }, links: [{ text: 'Home', url: 'https://e.com/' }, { text: 'Bad', url: 'javascript:alert(1)' }] }).find(f => f.path === 'top.htm').text;
  assert.ok(top.includes('Images/logo.png') && top.includes('https://e.com/') && !top.includes('javascript:'));
  // images named by the wizard appear on the diagram and sub model pages
  const im = RP2.buildSite(S, { ...all, imageFiles: [{ id: 'main', name: 'Diagram_main.jpg', label: 'Shop' }, { id: 'sales', name: 'Submodel_sales.jpg', label: 'Sales' }] });
  assert.ok(im.find(f => f.path === 'diagram.htm').text.includes('Images/Diagram_main.jpg') && im.find(f => f.path === 'Content/Submodel_sales.htm').text.includes('../Images/Submodel_sales.jpg'));

  // RTF: balanced braces, escapes, non-ASCII, title page, contents, page breaks
  find(S, 'prod').d = 'Caf\u00e9 {braces} back\\slash \u65e5\u672c\nline two <b>b</b>';
  const bal = r => { let n = 0; for (let i = 0; i < r.length; i++) { if (r[i] === '\\') { i++; continue; } if (r[i] === '{') n++; if (r[i] === '}') n--; if (n < 0) return -1; } return n; };
  const allO8 = { ...all, info: { ...all.info, modified: '2026-11-17' }, objs: null }, rtf = RP2.buildRtf(S, allO8);
  assert.ok(rtf.startsWith('{\\rtf1\\ansi') && rtf.endsWith('}') && bal(rtf) === 0, 'RTF braces balance');
  assert.ok(rtf.includes('Caf\\u233?') && rtf.includes('\\{braces\\}') && rtf.includes('back\\\\slash') && rtf.includes('\\u26085?') && rtf.includes('line two b'), 'escapes, non-ASCII as \\uN?, tags stripped'); assert.ok(!/[^\x00-\x7f]/.test(rtf), 'pure ASCII');
  // page 12240x15840, margins 1800/1440, Arial body, heading styles
  assert.ok(rtf.includes('\\paperw12240\\paperh15840') && rtf.includes('\\margl1800\\margr1800\\margt1440\\margb1440') && rtf.includes('Arial') && rtf.includes('Courier New') && rtf.includes('Times New Roman') && rtf.includes('heading 1;') && rtf.includes('toc 1;'));
  // the title page (Diagram Report / project / Version / company, author, Last Modified, Copyright), then the table of contents, then the body
  const at = (x, t) => x.indexOf(t); const tp = ['Diagram Report', 'Shop', 'Version 1.0', 'Acme', 'Ann', 'Last Modified 2026-11-17', 'Copyright 2026', 'Table of Contents'].map(t => at(rtf, t));
  assert.ok(tp.every((i, k) => i > 0 && (!k || i > tp[k - 1])), 'title page then Table of Contents: ' + tp);
  const heads = [...rtf.matchAll(/\\pard\\s([1-3]) ([^\\]*)\\par/g)].map(m => [+m[1], m[2]]), main = heads.slice(heads.findIndex(h => h[1] === 'Table of Contents') + 1); // body headings use heading styles 1-3
  assert.strictEqual([...rtf.matchAll(/\\pard\\s1[123] /g)].length, main.length, 'one contents line (toc styles 1-3) per heading');
  const hdr = ['Diagram Summary Report', 'Diagram Detail Reports', 'Shop', 'Model Summary Report', 'Model Detail Reports', 'Logical', 'Submodel Summary Report', 'Submodel Detail Reports', 'Main Model', 'Entity Summary Report', 'Entity Detail Reports', 'Customer', 'Key Summary Report', 'Key Detail Reports', 'Relationship Summary Report', 'Relationship Detail Reports', 'Relationship: Customer to Customer Order', 'Model Detail Reports', 'PostgreSQL 13.x-16.x', 'Submodel Summary Report', 'Submodel Detail Reports', 'Main Model', 'Table Summary Report', 'Table Detail Reports', 'Index Summary Report', 'Index Detail Reports', 'View Summary Report', 'View Detail Reports', 'Foreign Key Summary Report', 'Foreign Key Detail Reports'];
  const names = main.map(h => h[1]); let pos = -1; for (const w of hdr) { const i = names.indexOf(w, pos + 1); assert.ok(i > pos, 'heading order: ' + w + ' after ' + pos + ' in ' + names.join(' | ')); pos = i; }
  assert.ok(names.includes('Customer Order') && names.includes('Email'), 'each entity, then each attribute as a sub heading');
  const lvl = t => main.find(h => h[1] === t)[0]; assert.deepStrictEqual([lvl('Diagram Summary Report'), lvl('Shop'), lvl('Logical'), lvl('Customer'), lvl('Email')], [1, 2, 2, 2, 3], 'heading levels: indented contents');
  for (const col of ['Entity Name', 'Entity Type', 'Primary Keys', '# Attr', 'Key Name', 'Key Type', 'Unique', 'Parent Entity', 'Child Entity', 'Relationship Type', 'No of Keys', 'Table Name', 'Table Type', '# Col', 'Index Name', 'Index Type', 'Parent Table', 'Child Table', 'View Name', 'Column Names / Expressions', 'Alias Names', 'DatabasePlatform', 'Author']) assert.ok(rtf.includes('\\b ' + col + '\\b0'), 'summary/detail column: ' + col);
  for (const l of ['Column Name', 'Foreign Key Name', 'Relationship Name', 'Owner Name', 'Primary Keys', 'Physical Only']) assert.ok(rtf.includes(l), 'detail row ' + l);
  { // the physical table's `Physical Only` row reads the physical-only flag (e.po), never the logical-only one (e.lo); the logical page says `Logical Only`
    const P = clone(S); find(P, 'cust').po = true; const pr = RP2.buildRtf(P, allO8);
    const yesRow = t => { const m = [...t.matchAll(/Physical Only[^\n]*/g)].map(x => x[0]); return m; };
    assert.ok(yesRow(pr).some(x => /YES|Yes/.test(x)) && !yesRow(rtf).some(x => /YES|Yes/.test(x)), 'Physical Only is YES only for the table with the physical-only flag');
    const L2 = clone(S); find(L2, 'cust').lo = true; assert.ok(!yesRow(RP2.buildRtf(L2, allO8)).some(x => /YES|Yes/.test(x)), 'a logical-only entity does not make Physical Only YES');
  }
  assert.ok(rtf.includes('Diagram Name') && rtf.includes('Copyright Year') && rtf.includes('Model Notation') && rtf.includes('Logical') && rtf.includes('Foreign Key: Customer to Customer Order'.replace('Customer Order', 'customer_order'.replace('customer_order', 'Customer Order'))), 'detail rows');
  assert.ok(rtf.includes('Remember bold') && rtf.includes('Jane Doe'), 'entity detail: note and custom property');
  // nothing ticked: only the title page and the (empty) contents
  const empty = RP2.buildRtf(S, { ...all, objs: [] }); assert.ok(!/Entity Summary Report|Diagram Detail Reports/.test(empty) && empty.includes('Table of Contents') && empty.includes('Diagram Report'), 'nothing ticked, nothing reported');
  const onlyEnt = RP2.buildRtf(S, { ...all, objs: ['e:cust'] }); assert.ok(onlyEnt.includes('Entity Detail Reports') && !onlyEnt.includes('Table Detail Reports') && !/Customer Order\\par/.test(onlyEnt.split('Table of Contents')[1] || ''), 'one ticked entity: its logical report only');
  // creation options, page breaks, orientation, page numbers
  const pages = x => (x.match(/\\page\n/g) || []).length, none = RP2.buildRtf(S, { ...allO8, titlePage: false, toc: false, breaks: [] }), some = RP2.buildRtf(S, { ...allO8, titlePage: false, toc: false, breaks: ['entity'] });
  assert.ok(!none.includes('Diagram Report') && !none.includes('Table of Contents') && pages(some) === pages(none) + S.e.length * 2, 'title page and contents off; a page after each entity / table detail: ' + [pages(none), pages(some)]);
  assert.ok(pages(rtf) > pages(some), 'all breaks ticked: the most pages');
  assert.ok(RP2.buildRtf(S, { ...allO8, orient: 'landscape' }).includes('\\paperw15840\\paperh12240\\landscape') && RP2.buildRtf(S, { ...allO8, pageNums: true }).includes('\\chpgn') && !rtf.includes('\\chpgn'), 'orientation and page numbers');
  assert.deepStrictEqual(RP2.reportDefaults(S).breaks.length, 31); assert.strictEqual(RP2.SECTIONS[0][1], 'After Alias Details'); assert.strictEqual(RP2.SECTIONS[30][1], 'After Entity Group Details');
  // hostile text: control words, braces, a destination, in every place model or user text reaches
  const H = clone(S); const hostile = '\\par}{\\*\\shppict{\\pict\\pngblip FFFF}}{\\field{\\*\\fldinst INCLUDETEXT "c:\\\\x"}}';
  H.name = hostile; find(H, 'cust').n = 'C' + hostile; find(H, 'cust').d = hostile; find(H, 'cust').note = hostile; find(H, 'cust').a[1].n = 'a' + hostile; H.views[0].n = 'V' + hostile; H.views[0].sql = hostile;
  const hr = RP2.buildRtf(H, { ...allO8, title: hostile, info: { project: hostile, author: hostile, company: hostile, copyright: hostile, version: hostile, modified: hostile }, desc: hostile });
  assert.strictEqual(bal(hr), 0, 'braces still balance'); const esc1 = hostile.replace(/[\\{}]/g, '\\$&');
  assert.ok(hr.includes(esc1), 'the text is there, every backslash and brace escaped');
  // what is left once the escaped pairs (\\ \{ \}) are removed is our own markup: its groups and control words are only ours, none from the text
  const ours = hr.replace(/\\[\\{}]/g, ''), groups = new Set([...ours.matchAll(/\{(\\?[a-z*]+)/g)].map(m => m[1])), words = new Set([...ours.matchAll(/\\([a-z]+)-?\d* ?/g)].map(m => m[1]));
  assert.deepStrictEqual([...groups].sort(), ['\\f', '\\fonttbl', '\\rtf', '\\s', '\\stylesheet'], 'only our groups (font, style, rtf)');
  for (const w of ['shppict', 'field', 'fldinst', 'pict', 'pngblip']) assert.ok(!words.has(w), 'no control word ' + w + ' from the text');
  // pictures: only a well-formed PNG is embedded
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', withImg = RP2.buildRtf(S, { ...allO8, objs: ['e:cust', 'main'], rtfSubs: ['main'], rtfImages: { main: PNG } });
  assert.ok(/\{\\pict\\pngblip\\picw1\\pich1\\picwgoal15\\pichgoal15\n89504e47/.test(withImg) && bal(withImg) === 0 && withImg.includes('Main Model Image'), 'a ticked submodel image is embedded, titled');
  assert.ok(!RP2.buildRtf(S, { ...allO8, objs: ['e:cust', 'main'], rtfSubs: [], rtfImages: { main: PNG } }).includes('\\pict'), 'an unticked image is not embedded');
  for (const bad of ['', 'AAAA', PNG.replace('iVBOR', 'iVBOS') + '}{\\x', PNG + '\\x', '<script>', 'iVBORw0KGgo' + '!'.repeat(10)]) assert.strictEqual(RP2.rtfPicture(bad, 8640), '', 'not embedded: ' + bad.slice(0, 20));
  assert.ok(!RP2.buildRtf(S, { ...allO8, objs: ['e:cust', 'main'], rtfSubs: ['main'], rtfImages: { main: 'iVBORw0KGgo}{\\x' } }).includes('\\pict'), 'a hostile picture is dropped');

  // the Model page shows the platform name and the notation (Logical or Physical); with every property ticked the entity page keeps the headings that are empty,
  // the attribute page has the extra sections, and hostile text in them stays text
  {
    const site = RP2.buildSite(S, { ...all, imageFiles: [] }), at = f => site.find(x => x.path === f).text, cid = find(S, 'cust').id;
    const model = at('Content/Model.htm'); assert.ok(model.includes('PostgreSQL 13.x-16.x') && !model.includes('>postgres<') && !model.includes('>ie<') && model.includes('Logical') && model.includes('Physical'), 'Model page values');
    const ord = at('Content/Tbl_' + find(S, 'ord').id + '.htm');
    for (const h of ['Check Constraints', 'Object Permissions', 'Security Types', 'Bound Custom Properties', 'Find Usages - Model Usage', 'Find Usages - Submodel Usage', 'Transfer Details Rules']) assert.ok(ord.includes('<h2>' + 'Customer Order ' + h + '</h2>'), 'entity page heading kept when empty: ' + h);
    assert.ok(at('Content/Tbl_' + cid + '.htm').includes('Main Model') && at('Content/Tbl_' + cid + '.htm').includes('Sales'), 'Submodel Usage lists the main model and the sub model that holds the entity');
    const a = at('Content/Tbl_' + cid + '_Attr.htm'); for (const h of ['Logical Attribute Properties', 'Domain Restrictions', 'Security Types', 'Bound Custom Properties']) assert.ok(a.includes(h), 'attribute page: ' + h);
    for (const l of ['CheckConstraint', 'Check Constraint Name', 'Bound Validation Rule', 'Declared Default', 'Bound Default Value']) assert.ok(a.includes('<th>' + l + '</th>'), l);
    const H = clone(S); const hos = '<script>alert(1)</script>'; find(H, 'cust').a[1].n = 'a' + hos; find(H, 'cust').a[1].rt = hos; find(H, 'cust').a[1].rn = hos;
    const hs = RP2.buildSite(H, { ...all, imageFiles: [] }).map(x => x.text).join('\n'); assert.ok(!hs.includes('<script>alert'), 'no raw script from attribute names or constraints');
    const rtfOld = RP2.buildRtf(S, { ...all, info: all.info }); assert.ok(rtfOld.includes('Model Notation') && !/Model Notation[^\n]*\bie\b/.test(rtfOld), 'RTF notation is not an internal id');
    const none = RP2.buildSite(S, { ...RP2.reportDefaults(S), objs: null, props: [], imageFiles: [] }).map(x => x.path); assert.ok(!none.some(f => /Tbl_|Model/.test(f)), 'no property ticked: no object pages (P6 RP15)');
  }
  // the single-file report has the note, attachments, security and says its PDF is an extra
  const single = RP2.buildReport(S, {}); assert.ok(single.includes('Remember') && single.includes('Jane Doe') && single.includes('GDPR') && single.includes('analyst') && /its PDF, are extras/.test(single) && !/<script>alert/.test(single));
}
console.log('report ok (site, rtf)');
// ---- report content: the HTML site follows the file structure, entity and attribute pages and tree
{
  const RP3 = require('../report.js'), S = sample(), all = { ...RP3.reportDefaults(S), props: RP3.ALL_PROPS, objs: null };
  const site = (o = {}) => Object.fromEntries(RP3.buildSite(S, { ...all, ...o }).map(f => [f.path, f.text]));
  const by = site(), ord = by['Content/Tbl_ord.htm'];
  // the wizard's property tree names the entity name and the default table name apart, and the attribute's base entity and logical rolename
  const labels = t => t.flatMap(n => (typeof n[1] === 'string' ? [n[1]] : labels(n[1]))), diag = labels(RP3.PROPS.diagram);
  for (const l of ['Logical Entity Name', 'Default Table Name', 'Base Entity', 'Logical Rolename']) assert.ok(diag.includes(l), 'property leaf ' + l);
  assert.ok(!labels(RP3.PROPS.diagram).slice(labels(RP3.PROPS.diagram).indexOf('Base Entity'), labels(RP3.PROPS.diagram).indexOf('Domain Information')).some(l => /^(Primary|Foreign) Keys$/.test(l)), 'the attribute detail has no Primary Keys / Foreign Keys leaf (not in the observed tree)');
  // entity page: no Primary Keys row in HTML (the RTF detail has one); the heading is the banner, not repeated
  assert.ok(!ord.includes('<th>Primary Keys</th>') && /<th>Logical Entity Name<\/th>/.test(ord) && !ord.includes('<h1>Customer Order</h1>'), 'no Primary Keys row, no repeated heading');
  assert.ok(/Primary Keys[^\n]*Id/.test(RP3.buildRtf(S, { ...all, info: all.info })) || RP3.buildRtf(S, all).includes('Primary Keys'), 'the RTF detail keeps its Primary Keys row');
  // attribute rows: a link to the attribute page and a mark image AFTER it, no (PK) / (FK) text
  assert.ok(/<td><a href="Tbl_ord_Attr\.htm#Attr_ordpk">Id<\/a><img src="\.\.\/Support\/pk\.svg" alt="\(PK\)"><\/td>/.test(ord) && /Customer_Id<\/a><img src="\.\.\/Support\/fk\.svg" alt="\(FK\)">/.test(ord), 'link then mark image');
  assert.ok(!/Id \(PK\)|\(FK\)<\/td>/.test(ord) && by['Support/pk.svg'] && by['Support/fk.svg'] && by['Content/Tbl_ord_Attr.htm'].includes('id="Attr_ordpk"'), 'no text suffix; the mark files and the anchors exist');
  assert.ok(!/ \(PK\)|\(FK\)/.test(RP3.buildRtf(S, all).replace(/\\u\d+\?/g, '')), 'the RTF rows carry no (PK)/(FK) text');
  // relationships: one banner, two captions, only relationships whose both entities are reported, empty Foreign Keys, Is Supertype / Is Subtype
  assert.ok(ord.includes('<h2>Customer Order Relationships</h2><h3>Parent Relationships:</h3>') && ord.includes('<h3>Child Relationships:</h3>') && !ord.includes('Parent Relationships</h2>'), 'one banner, two captions');
  assert.ok(/<th>Is Supertype<\/th>/.test(ord) && /<th>Is Subtype<\/th>/.test(ord) && !/<th>Subtype<\/th>/.test(ord), 'column names');
  const two = site({ objs: ['e:cust', 'e:ord'] })['Content/Tbl_ord.htm'], rows = h => [...h.matchAll(/<tr><td>([^<]*)<\/td><td>(?:Non-)?Identifying/g)].map(m => m[1]);
  assert.deepStrictEqual(rows(ord), ['Customer', 'OrderLine'], 'all entities reported: both neighbours'); assert.deepStrictEqual(rows(two), ['Customer'], 'OrderLine is not in the report: its relationship is not listed');
  assert.ok(!/Customer_Id<\/td><td>NO/.test(two) && /<td>Customer<\/td><td>Non-Identifying<\/td><td>[^<]*<\/td><td><\/td><td><\/td><td><\/td><td><\/td><td>NO<\/td>/.test(two), 'the Foreign Keys column is empty, Is Supertype NO');
  const sub = site({ objs: ['e:party', 'e:person'] }); assert.ok(/<td>Person<\/td>[^]*?<td>YES<\/td><\/tr><\/table>/.test(sub['Content/Tbl_party.htm']) && /<td>Party<\/td>[^]*?<td>YES<\/td><\/tr>/.test(sub['Content/Tbl_person.htm']), 'a subtype relationship reads YES');
  assert.ok(site({ objs: ['e:stu'] })['Content/Tbl_stu.htm'].includes('Parent Relationships:') && !site({ objs: ['e:stu'] })['Content/Tbl_stu.htm'].includes('None.'), 'both captions and empty tables (no "None." row)');
  // permissions columns, where used rows
  assert.ok(/<th>User\/Role Name<\/th><th>Grantee Type<\/th><th>Permission Type<\/th><th>Action Type<\/th><th>Is Action Extended<\/th><th>Is System<\/th>/.test(ord), 'Object Permissions columns');
  assert.ok(/Logical<br>Customer Order<\/td>[^]*PostgreSQL[^<]*<br>Customer Order<\/td>/.test(ord) && /<td>Logical<\/td><td>Main Model<\/td><\/tr><tr><td>PostgreSQL[^<]*<\/td><td>Main Model/.test(ord), 'one Where Used row per model, the physical model included');
  // attribute page: heading, rows, underlying attribute name of a foreign key, Logical Only / RoleName / Note, Where Used and rules per attribute
  const at = by['Content/Tbl_ord_Attr.htm'], fkA = S.e.find(e => e.id === 'ord').a.find(a => a.fk);
  assert.ok(/<title>Customer Order Attribute Details<\/title>/.test(at) && !at.includes('Customer Order attributes') && at.includes(`id="Attr_${fkA.id}">${fkA.n}</h2>`), 'headings: the attribute name, not Entity.attribute');
  const row = (h, l) => (new RegExp(`<th>${l}</th><td>([^<]*)</td>`).exec(h) || [])[1];
  assert.deepStrictEqual(['Base Entity', 'Attribute Name', 'Logical Rolename', 'ColumnName', 'RoleName', 'Domain', 'Logical Only', 'Definition', 'Note'].map(l => (new RegExp(`<th>${l}</th>`).test(at))), Array(9).fill(true), 'every row, Note and Logical Only too');
  assert.strictEqual(row(at, 'Attribute Name'), 'Id', 'a primary key shows its own name'); assert.ok(/<h2 id="Attr_[^"]*">Customer_Id<\/h2><table><tr><th>Base Entity<\/th><td>Customer Order<\/td><\/tr><tr><th>Attribute Name<\/th><td>Id<\/td>/.test(at), 'a foreign key: the attribute name is the key it came from');
  assert.ok(at.includes('Customer_Id Find Usages</h2>') && at.includes('Customer_Id Transfer Details Rules</h2>') && /Customer Order\.Customer_Id/.test(at), 'Where Used and rules sections per attribute');
  // the keys page and the tree
  const keys = by['Content/Keys.htm']; assert.ok(/<h2 id="Index_[^"]+">Customer Order\.PK<\/h2><table><tr><th>Entity Name<\/th><td>Customer Order<\/td><\/tr><tr><th>Logical Only<\/th><td>NO<\/td><\/tr><tr><th>Unique<\/th><td>YES<\/td><\/tr><tr><th>Key Type<\/th><td>PrimaryKey<\/td>/.test(keys) && keys.includes('Customer Order.PK Index Columns</h2><table><tr><th>ColumnName</th><th>Sort Order</th>'), 'key page');
  const tree = by['tree.htm']; assert.ok(/Title<\/a><ul><li><a href="diagram\.htm"[^>]*>Untitled<\/a><ul><li>Logical<ul><li>Main Model<ul>\s*<li><details open><summary>Entities<\/summary>/.test(tree), 'Title > project > Logical > Main Model > Entities');
  assert.ok(/<summary>Attributes<\/summary>/.test(tree) && /<summary>Keys<\/summary>/.test(tree) && tree.includes('Tbl_ord_Attr.htm#Attr_ordpk') && /Content\/Keys\.htm#Index_[^"]+" target="main">Customer Order\.PK</.test(tree), 'attribute leaves, the Attributes folder and the Keys folder');
  const attrList = [...tree.split('<summary>Attributes</summary>')[1].split('</details>')[0].matchAll(/target="main">([^<]*)</g)].map(m => m[1]); assert.ok(attrList.includes('Id.Customer Order') && attrList.every((x, i) => !i || attrList[i - 1].split('.')[0].localeCompare(x.split('.')[0]) <= 0), 'attributes are labelled attribute.Entity');
  // nothing ticked: the title page and the project node only, no entity pages and no tree folders (the default writes no entity page)
  const none = Object.fromEntries(RP3.buildSite(S, { ...RP3.reportDefaults(S, ['cust']) }).map(f => [f.path, f.text])); assert.ok(!Object.keys(none).some(p => /Tbl_|Keys/.test(p)) && !none['tree.htm'].includes('Entities'), 'default: no property ticked, no entity page');
}
console.log('report ok (content)');
