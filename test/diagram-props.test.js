// run: node test/diagram-props.test.js
// Diagram Properties and Model Properties: the stored fields and their checks, the Git format round trip, the script header (Company, Project, Author), the model's PreSQL and PostSQL, the report.
const assert = require('assert');
const MD = require('../model.js'), DD = require('../ddl.js'), RP = require('../report.js'), REPO = require('../repo.js'), PG = require('../physical-generate.js');
const { sample, clone } = require('./fixtures');

const bad = (M, why) => assert.ok(MD.validate(M), why); // refused
const good = (M, why) => assert.strictEqual(MD.validate(M), null, why);
const mk = () => ({ v: 2, e: [{ id: 'a', n: 'Customer', x: 0, y: 0, a: [{ id: 'ak', n: 'Id', t: 'INTEGER', pk: true }] }], r: [] });

// ---- the fields: accepted when well formed, refused when malformed
{
  const M = mk(); M.name = 'HarbourModel'; M.desc = 'Diagram description text'; M.au = 'Ann Author'; M.co = 'Acme Ltd'; M.ve = 'v9.9'; M.cy = 2031; M.cr = 'All rights reserved Acme';
  good(M, 'every Diagram Properties field is accepted');
  for (const [k, v, why] of [['cy', 999, 'a year below 1000'], ['cy', 10000, 'a year above 9999'], ['cy', 2031.5, 'a fractional year'], ['cy', '2031', 'a year that is text'], ['au', 5, 'a number as author'], ['co', 'x\u0000y', 'a control character in the company'],
    ['ve', 'a\nb', 'a line break in the version'], ['cr', 'x'.repeat(201), 'an owner past 200 characters'], ['au', 'x'.repeat(201), 'an author past 200 characters']]) { const B = clone(M); B[k] = v; bad(B, why); }
  const B = clone(M); B.desc = 'x\u0000'; bad(B, 'a NUL in the description');
  const C = mk(); C.lp = { ab: [] }; good(C, 'logical model properties with an empty binding list');
  C.lp = { pre: 'x' }; bad(C, 'PreSQL belongs to a physical model, not the logical one'); C.lp = { zzz: 1 }; bad(C, 'an unknown logical property'); C.lp = [1]; bad(C, 'an array as logical properties');
  C.lp = { ab: [{ id: 'nope' }] }; bad(C, 'a binding to a custom property that does not exist');
}
// ---- Model Properties of a physical model
{
  const M = mk(); M.target = 'sqlserver'; MD.ensurePhysical(M);
  M.pp = { pre: 'PRE_SCRIPT_MODEL;', post: 'POST_SCRIPT_MODEL;', off: true, nh: { sp: 'underscore', cs: 'upper', iv: 'underscore' } }; good(M, 'PreSQL, PostSQL, the Generate flag and the Name Handling are accepted');
  for (const [pp, why] of [[{ pre: 5 }, 'PreSQL that is not text'], [{ post: 'x'.repeat(20001) }, 'PostSQL past 20000 characters'], [{ off: false }, 'off that is not true'], [{ nh: { sp: 'bogus' } }, 'an unknown spaces value'], [{ nh: { zz: 'remove' } }, 'an unknown name handling key'],
    [{ pre: 'SELECT 1; /*! DROP */' }, 'an executable comment in PreSQL'], [{ pre: 'a\u0000b' }, 'a NUL in PreSQL']]) { const B = clone(M); B.pp = pp; bad(B, why); }
  const E = clone(M); MD.syncPhysical(E); E.physical[0].pp = { pre: 'x'.repeat(20001) }; bad(E, 'the check covers the saved physical models, not only the working copy');
  // a new physical model does not inherit another one's properties
  const N = clone(M); MD.syncPhysical(N); const added = MD.addPhysical(N, 'Second'); assert.strictEqual(added.pp, undefined, 'a new physical model starts without PreSQL / PostSQL');
  // switching between physical models keeps each one's own
  MD.syncPhysical(N); MD.activatePhysical(N, added.id); assert.strictEqual(N.pp, undefined); MD.activatePhysical(N, N.physical[0].id); assert.strictEqual(N.pp.pre, 'PRE_SCRIPT_MODEL;', 'the first model keeps its PreSQL');
  // the Generate Physical Model wizard records the Name Handling it applied; the defaults record nothing
  const S = sample(); const o = PG.defaults(S); o.name = 'Phys'; o.platform = o.platform || 'sqlserver';
  const w = PG.generate(clone(S), { ...o, spaces: 'underscore', case: 'upper', invalid: 'underscore' }).entry; assert.deepStrictEqual(w.pp, { nh: { sp: 'underscore', cs: 'upper', iv: 'underscore' } });
  assert.strictEqual(PG.generate(clone(S), { ...o, name: 'Phys2' }).entry.pp, undefined, 'Preserve everything: nothing recorded');
}
// ---- bindings: the Data Dictionary's attachment and security objects bind to the model objects
{
  const M = mk(); M.target = 'sqlserver'; MD.ensurePhysical(M);
  M.atypes = [{ id: 'at', n: 'T', use: ['Model'] }]; M.atts = [{ id: 'att1', ty: 'at', n: 'Owner', vt: 'text', v: 'x' }]; M.sectypes = [{ id: 'st', n: 'S' }]; M.secprops = [{ id: 'sp1', ty: 'st', n: 'Level', vt: 'text' }];
  M.ab = [{ id: 'att1', v: 'diagram' }]; M.lp = { ab: [{ id: 'att1' }], sv: [{ id: 'sp1' }] }; M.pp = { ab: [{ id: 'att1', v: 'phys' }] }; good(M, 'bindings on the diagram, the logical model and a physical model');
  M.pp = { ab: [{ id: 'gone' }] }; bad(M, 'a binding to nothing on a physical model');
  M.pp = { ab: [{ id: 'att1' }], sv: [{ id: 'sp1' }] }; MD.syncPhysical(M);
  const DC = require('../dictionary.js'); DC.del(M, 'att', 'att1'); DC.del(M, 'secprop', 'sp1');
  assert.deepStrictEqual([M.ab, M.lp, M.pp, M.physical[0].pp], [undefined, {}, {}, {}], 'deleting a custom property unbinds it from the diagram and every model');
  good(M, 'and the model is still valid');
}
// ---- the Git format keeps every field
{
  const M = mk(); M.target = 'sqlserver'; MD.ensurePhysical(M); M.name = 'N'; M.au = 'A'; M.co = 'C'; M.ve = '1'; M.cy = 2030; M.cr = 'Own'; M.lp = { ab: [] }; M.pp = { pre: 'p;', post: 'q;', off: true, nh: { cs: 'lower' } }; MD.syncPhysical(M);
  const back = REPO.fromFiles(REPO.toFiles(M)); const m = back.model || back;
  for (const k of ['name', 'au', 'co', 've', 'cy', 'cr', 'lp', 'pp']) assert.deepStrictEqual(m[k], M[k], `${k} survives the Git format`);
  assert.deepStrictEqual(m.physical[0].pp, M.physical[0].pp, 'and the saved physical model keeps its own');
}
// ---- the script header: Model, Platform, Created, Company, Author (empty ones omitted)
{
  const M = mk(); M.name = 'HarbourModel'; M.co = 'Acme Ltd'; M.au = 'Ann Author';
  const head = d => DD.sql(M, d, { banner: DD.bannerOf(M, 'Wednesday', 'S2.model') }).split('\n').slice(0, 8);
  assert.deepStrictEqual(head('sqlserver').filter(l => !/^ \* Platform: /.test(l)).slice(0, 7), ['/*', ' * Archos DataLabs', ' * Model:    HarbourModel', ' * Created:  Wednesday', ' * Company:  Acme Ltd', ' * Author:   Ann Author', ' */'], 'Model, (Platform,) Created, Company, Author in that order');
  assert.ok(head('oracle').includes('-- Company:  Acme Ltd') && head('oracle').includes('-- Author:   Ann Author'), 'the line comments of the other platforms carry them too');
  const bare = mk(); const h = DD.sql(bare, 'sqlserver', { banner: DD.bannerOf(bare, 'Wednesday', 'S2.model') });
  assert.ok(/ \* Model:    S2\.model\n/.test(h) && !/Company|Author/.test(h.split('*/')[0]), 'an empty Company and Author are left out; the Project is the file name until named');
  assert.deepStrictEqual(DD.bannerOf({ name: 'N' }, '', ''), { project: 'N' });
  const hostile = mk(); hostile.co = 'a */ DROP TABLE x; /* b'; hostile.au = 'line\nbreak'; const hs = DD.sql(hostile, 'sqlserver', { banner: DD.bannerOf(hostile, 'D', 'f') }).split('*/')[0];
  assert.ok(!/DROP TABLE x; \/\*/.test(hs) && /Company:  a \* \/ DROP TABLE x; \/ \* b/.test(hs) && /Author:   line break/.test(hs), 'a comment end or a line break in Company / Author cannot leave the header');
}
// ---- the model's PreSQL after the header before the first table, PostSQL last; the Generate box
{
  const M = sample(); M.target = 'sqlserver'; M.pp = { pre: 'PRE_SCRIPT_MODEL;', post: 'POST_SCRIPT_MODEL;' };
  const s = DD.sql(M, 'sqlserver', { banner: { project: 'P' } }), at = x => s.indexOf(x);
  assert.ok(at(' */') < at('PRE_SCRIPT_MODEL;') && at('PRE_SCRIPT_MODEL;') < at('Table:'), 'PreSQL: after the header, before the first table');
  assert.ok(s.trimEnd().endsWith('POST_SCRIPT_MODEL;') && at('POST_SCRIPT_MODEL;') > s.lastIndexOf('FOREIGN KEY'), 'PostSQL: the last thing in the script, after the foreign keys');
  assert.strictEqual(DD.sql({ ...M, pp: { ...M.pp, off: true } }, 'sqlserver', { banner: { project: 'P' } }).includes('PRE_SCRIPT_MODEL'), false, 'Generate unticked: neither is written');
  assert.strictEqual(DD.sql(M, 'sqlserver', { banner: { project: 'P' } }), DD.sql(M, 'sqlserver', { banner: { project: 'P' } }), 'the same text twice');
  const T = clone(M); T.e[0].pre = 'TABLE_PRE;'; assert.ok(DD.sql(T, 'sqlserver').indexOf('PRE_SCRIPT_MODEL;') < DD.sql(T, 'sqlserver').indexOf('TABLE_PRE;'), 'a table\'s own PreSQL still follows the model\'s');
  const U = clone(M); U.pp = { pre: 'one; two;' }; assert.ok(DD.sql(U, 'postgres').includes('one; two;'), 'several statements are the point of hand-written SQL');
  assert.throws(() => DD.sql({ ...M, pp: { pre: 'SELECT 1 /*! DROP */' } }, 'sqlserver'), /Refusing to export/, 'an executable comment never reaches the script');
}
// ---- the report: the title page and the Diagram page carry the properties
{
  const M = mk(); M.name = 'HarbourModel'; M.desc = 'Diagram description text Acme'; M.au = 'Ann Author'; M.co = 'Acme Ltd'; M.ve = 'v9.9'; M.cy = 2031; M.cr = 'All rights reserved Acme';
  const d = RP.reportDefaults(M); assert.deepStrictEqual(d.info, { project: 'HarbourModel', author: 'Ann Author', company: 'Acme Ltd', copyright: '2031', copyOwner: 'All rights reserved Acme', version: 'v9.9' }, 'the report starts from the Diagram Properties');
  assert.strictEqual(RP.reportDefaults(mk()).info.copyright, String(new Date().getFullYear()), 'the copyright year is the current year until typed');
  const files = RP.buildSite(M, { ...d, objs: ['model'], props: ['dg.name', 'dg.desc', 'dg.author', 'dg.company', 'dg.version', 'dg.copyOwner', 'dg.copyYear'], info: { ...d.info, modified: '2026-11-18' } });
  const txt = p => (files.find(f => f.path === p) || { text: '' }).text.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
  const title = txt('title.htm'), model = Object.keys(files).length ? files.map(f => f.text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')).join(' ') : '';
  for (const t of ['Project : HarbourModel', 'Author Name : Ann Author', 'Organization : Acme Ltd', 'Version : v9.9', 'Copyright : 2031 All rights reserved Acme', 'Description : Diagram description text Acme']) assert.ok(title.includes(t), 'title page: ' + t);
  assert.ok(/Copyright All rights reserved Acme/.test(model) && /CopyrightYear 2031/.test(model), 'the Diagram page: Copyright = the owner, CopyrightYear = the year');
  const H = clone(M); H.au = '<img src=x onerror=1>'; H.co = '"><script>1</script>'; H.name = "x' onload='1";
  const hs = RP.buildSite(H, { ...RP.reportDefaults(H), objs: ['model'], props: ['dg.name', 'dg.author', 'dg.company'] }).map(f => f.text).join('\n');
  assert.ok(!/<img src=x|<script>1/.test(hs) && /&#60;img src=x onerror=1&#62;/.test(hs), 'hostile text in the properties is escaped in the report');
}
// ---- the title block follows the Diagram Properties
{
  const O = require('../diagram-objects.js'), M = mk(); M.au = 'Ann Author'; M.co = 'Acme Ltd'; M.ve = 'v9.9'; M.cy = 2031; M.cr = 'All rights reserved Acme'; M.name = 'HarbourModel';
  const o = O.addTitle(M, { x: 5, y: 5 }, {}, '2026-11-18'), rows = O.titleRows({ M, file: 'S2.model' }, o), by = n => rows.find(r => r[0] === n)[1];
  assert.deepStrictEqual(rows.map(r => r[0]), ['Project', 'File Name', 'SubModel', 'Author', 'Company', 'Version', 'Copyright (c)']);
  assert.deepStrictEqual([by('Project'), by('File Name'), by('SubModel'), by('Author'), by('Company'), by('Version'), by('Copyright (c)')], ['HarbourModel', 'S2.model', 'Main Model', 'Ann Author', 'Acme Ltd', 'v9.9', '2031 All rights reserved Acme']);
}
console.log('diagram properties ok');
