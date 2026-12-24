// DR-1/2: the register is closed by object kind. Shapes after ':' describe
// children; '@' denotes an ID lookup, '-' a local-only ID, '[]' a list,
// and '*' an opaque, never-projected dictionary with user-defined keys.
const row = groups => Object.freeze(Object.fromEntries(Object.entries(groups).flatMap(([cls, fields]) =>
  fields.split(' ').map(field => { const [key, shape = ''] = field.split(':'); return [key, Object.freeze({ cls, shape })]; }))));
const dictionaryBindings = 'df ru rv udt rt';
const governanceBindings = 'frz nt ab:GovernanceBinding[] sv:GovernanceBinding[]';
const REGISTER = Object.freeze({
  M: row({ S: 'name target catalog e:E[] r:R[] sc:S[] domains:D[] glossary:Glossary[] diagrams:Diagram[] schemas:Schema[] views:V[]',
    I: 'desc dflows:DataFlow[] dmrules:Rule[] flows:Flow[] udm:Usage[] bdo:Business[] systems:System[]', P: 'au co cr', G: 'naming:Naming attach:Attachment[]',
    X: 'v ve cy platform version mapping lines notation subinh seq:Seq opt:Options props:* concepts:Concept[] crels:ConceptRel[] vr:ViewRel[] procs:Proc[] metrics:Metric[] dmp:Movement[] dn:Denorm[] physical:Physical[] pm sfx typemap:* gen:Gen fkv draw:Draw[] fonts:* colors:* cinh ql:* ab:* lp:Bindings pp:Bindings '
      + 'defaults:DictionaryExpression[] rules:DictionaryExpression[] refvals:ReferenceValues[] udts:UserType[] nsts:DictionaryName[] atypes:PropertyType[] atts:DictionaryProperty[] sectypes:DictionaryName[] secprops:DictionaryProperty[]' }),
  E: row({ S: 'id:@E n pn sc lo po a:A[] ak:Key[] idx:Key[]', I: 'bn note d tags:* cmt:Comment[] lin:Lineage', C: 'pre post ck:Check[]', P: 'steward gr:Grant[]', G: `sub cls ns sec:Security att:* ref ${governanceBindings}`,
    X: `x y sz:Size bg ol fc:* ff:* rs:* col no pkn kind st:Storage cap:Capacity cx:* dng ${dictionaryBindings}` }),
  A: row({ S: 'id:@A n pn t pt:Types pk nn uq ai gbd fk:FK dom:@D', I: 'd note tags:* lin:Lineage', C: 'def rx', P: 'steward', G: `gt gi ref ${governanceBindings}`, X: `dsave rn cap:Capacity seed inc cx:* ${dictionaryBindings}` }),
  Types: row({ S: 'postgres mysql sqlite oracle sqlserver db2 databricks snowflake' }),
  FK: row({ S: 'rel:@R ref:@A role also:FKLink[]', X: 'crole col nat ov nul ns:FKNotes' }),
  FKLink: row({ S: 'rel:@R ref:@A role', X: 'crole col nat ov nul ns:FKNotes' }),
  FKNotes: row({ I: 'd note' }),
  Key: row({ S: 'id:- n pn cols:@A[] uq', X: 'st:Storage' }),
  R: row({ S: 'id:@R p:@E c:@E ident card opt copt cd cn sk:@A[] vp vc sc:@S', I: 'd bn note dh noteh', G: 'att:*',
    X: 'sub no lo po dng nck nfr dis dfr idf nvl inh cinh cfz cname cx:* bd:* ls col trg:* pkey cnt:* hid vpos:* dk:*' }),
  S: row({ S: 'id:@S p:@E type mem disc:@A', I: 'd note cmt:Comment[]', G: 'att:*', X: 'col' }),
  D: row({ S: 'id:@D n t nn', I: 'd', C: 'def', G: governanceBindings, X: `an cn pt:Types ${dictionaryBindings}` }),
  Glossary: row({ S: 'id:- term abbr', I: 'def syn cat', P: 'steward', G: 'status' }),
  Diagram: row({ S: 'id:- n', I: 'd', X: 'par inh objs:DiagramObject[] ha:* disp:*' }),
  DiagramObject: row({ S: 'id:-', X: 'x y' }),
  Schema: row({ S: 'n', I: 'd tags:*' }),
  V: row({ S: 'id:@V n pn sc tb:Source[] vc:ViewColumn[]', I: 'note d', C: 'sql w g h', P: 'gr:Grant[]', X: 'x y dist cl alpha chk lo po col' }),
  Source: row({ S: 'id:@source e:@object', X: 'al' }),
  ViewColumn: row({ S: 'id:@column al t:@source a:@A c:@origin', C: 'x', I: 'd' }),
  ViewRel: row({ S: 'id:- p c', X: 'bd:* ls col' }),
  Check: row({ S: 'id:-', C: 'x', X: 'n' }),
  Comment: row({ I: 't', P: 'u d' }),
  Grant: row({ S: 'id:-', P: 'to k priv rv' }),
  Security: row({ G: 'cls pii law' }),
  Naming: row({ G: 'style requireTerms' }),
  Attachment: row({ S: 'id:-', G: 'n t d opts' }),
  Storage: row({ X: 'ts part clu ora:OracleStorage pt:Partition' }),
  OracleStorage: row({ X: 'org onCommit buf cache temp compress rowMove nolog par ext pctFree pctUsed iniTrans maxTrans parDeg parInst initExt nextExt pctInc minExt maxExt freeLists freeGroups' }),
  Partition: row({ X: 'ty cols rows:PartitionRow[]' }),
  PartitionRow: row({ X: 'n v ts nl buf pctFree pctUsed iniTrans maxTrans initExt nextExt pctInc minExt maxExt freeLists freeGroups' }),
  Size: row({ X: 'w h' }),
  Capacity: row({ X: 'rows grow per aw pn max unit dyn' }),
  Bindings: row({ X: 'ab:* sv:* off nh:NameHandling', C: 'pre post' }),
  // Dictionary declarations and their IDs stay local; binding leaves inherit their path's class.
  DictionaryExpression: row({ X: 'id n x d ab:DictionaryBinding[] cmt:DictionaryComment[]' }),
  DictionaryBinding: row({ X: 'id v' }),
  DictionaryComment: row({ X: 't u d' }),
  GovernanceBinding: row({ G: 'id v' }),
  ReferenceValues: row({ X: 'id n k not min max items:ReferenceValueItem[] d ab:DictionaryBinding[] cmt:DictionaryComment[]' }),
  ReferenceValueItem: row({ X: 'v d' }),
  UserType: row({ X: 'id n t nn df ru d ab:DictionaryBinding[] cmt:DictionaryComment[]' }),
  DictionaryName: row({ X: 'id n' }),
  PropertyType: row({ X: 'id n use' }),
  DictionaryProperty: row({ X: 'id ty n vt' }),
  NameHandling: row({ X: 'sp cs iv' }),
  Seq: row({ X: 'e r' }),
  Options: row({ X: 'entNameLen rolePrefix fkSync attrOrder caseShift dtype dwidth dscale dnull pkSeq noContain' }),
  Concept: row({ S: 'id:- n e', I: 'd', X: 'x y col' }),
  ConceptRel: row({ S: 'id:- a b card r sub v1 v2', X: 'bd:* ls col' }),
  Proc: row({ S: 'id:-', X: 'n kind e sc pn', I: 'd', C: 'sql' }),
  Metric: row({ S: 'id:-', X: 'n sc', I: 'd', C: 'yaml' }),
  System: row({ S: 'id:-', I: 'd', X: 'n kind type conn:Conn tables:SystemTable[]' }),
  Conn: row({ X: 'host svc port dbms ver path ftype enc' }),
  SystemTable: row({ S: 'id:-', X: 'n en o d lin:Lineage cols:SystemColumn[]' }),
  SystemColumn: row({ X: 'n t nn pk d' }),
  Flow: row({ S: 'id:-', I: 'd', C: 'rule', X: 'from:Endpoint to:Endpoint lv' }),
  Endpoint: row({ X: 'e a s t c' }),
  DataFlow: row({ S: 'id:-', I: 'd tr:Transform[]', X: 'n cm:FlowNode[] st:FlowEdge[]' }),
  FlowNode: row({ S: 'id:-', X: 'ep:Endpoint x y' }),
  FlowEdge: row({ S: 'id:-', X: 'a b' }),
  Transform: row({ S: 'id:-', I: 'biz', C: 'code', X: 'n type in:Endpoint[] out:Endpoint[] rules:RuleValue[] ab x y' }),
  Lineage: row({ I: 'rules:RuleValue[]', X: 'freq last' }),
  Rule: row({ S: 'id:-', I: 'x v items di', X: 'n type' }),
  RuleValue: row({ X: 'r', I: 'v' }),
  Movement: row({ S: 'id:-', X: 'm sl tl sync src:* tgt:*' }),
  Usage: row({ I: 'd nt', X: 'a b' }),
  Business: row({ S: 'id:-', I: 'd note', X: 'n pn x y root ents' }),
  Denorm: row({ S: 'id:-', X: 'n kind base col cols en kids parent parts:DenormPart[] rep t tabs tn to' }),
  DenormPart: row({ X: 'en own sub tn' }),
  Physical: row({ S: 'id:-', I: 'd cmt:Comment[]', X: 'n catalog sfx target platform version mapping dn:Denorm[] e:E[] r:R[] sc:S[] views:V[] vr:ViewRel[] diagrams:Diagram[] draw:Draw[] bdo:Business[] gen:Gen pp:Bindings subinh typemap:*' }),
  Gen: row({ X: 'comments colComments' }),
  Draw: row({ S: 'id:-', X: 'x y sz bg ol fc ff rs col n t w h' }),
});

const own = (o, key) => o && Object.hasOwn(o, key) ? o[key] : undefined;
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const list = v => Array.isArray(v) ? v : [];
const rows = (o, key) => list(own(o, key)).filter(object);
const scalar = v => typeof v === 'string' || typeof v === 'boolean' || Number.isFinite(v);
const numbered = (items, prefix) => new Map(items.map((o, i) => [own(o, 'id'), `${prefix}${i + 1}`]));

// This slice is structure-only even when asked for text. Enabling any text
// awaits the data rules decisions and the pre-egress controls (DR-8–13).
// scope: null (whole model) or a Set of entity IDs; full closure is PR2b.
function build(M, scope = null, switches = {}) {
  void switches; // No switch may enable text in this slice.
  if (!object(M) || !Array.isArray(own(M, 'e')) || !Array.isArray(own(M, 'r'))) throw new TypeError('Expected a model with e and r lists');
  if (scope !== null && !(scope instanceof Set)) throw new TypeError('Expected a Set of entity IDs or null');
  const e = rows(M, 'e').filter(o => scope === null || scope.has(own(o, 'id')));
  const E = numbered(e, 'E'), A = new Map(e.flatMap(o => [...numbered(rows(o, 'a'), `${E.get(own(o, 'id'))}.`)]));
  const r = rows(M, 'r').filter(o => E.has(own(o, 'p')) && E.has(own(o, 'c')));
  const sc = rows(M, 'sc').filter(o => E.has(own(o, 'p'))), domains = rows(M, 'domains');
  // Do not project views in scoped previews until their dependency closure is available.
  const views = scope === null ? rows(M, 'views') : [];
  const maps = { E, A, R: numbered(r, 'R'), S: numbered(sc, 'S'), D: numbered(domains, 'D'), V: numbered(views, 'V') };
  const sources = new Map(), columns = new Map(), origins = new Map();
  for (const v of views) {
    const id = own(v, 'id'), alias = maps.V.get(id), tb = rows(v, 'tb');
    sources.set(id, numbered(tb, `${alias}.T`));
    columns.set(id, numbered(rows(v, 'vc'), `${alias}.`));
    origins.set(id, new Map(tb.map(t => [own(t, 'id'), own(t, 'e')])));
  }
  const aliasMap = new Map([E, A, maps.R].flatMap(m => [...m].map(([id, alias]) => [alias, id])));
  const top = { e, r, sc, domains, views };

  function project(kind, data, view) {
    if (!object(data)) return;
    if (kind === 'V') view = own(data, 'id');
    if ((kind === 'FK' || kind === 'FKLink') && (!A.has(own(data, 'ref')) || !maps.R.has(own(data, 'rel')))) return;
    function value(shape, input) {
      if (input === undefined || shape === '-') return;
      if (shape.endsWith('[]')) return Array.isArray(input)
        ? input.map(item => value(shape.slice(0, -2), item)).filter(item => item !== undefined) : undefined;
      if (!shape) return scalar(input) ? input : undefined;
      if (!shape.startsWith('@')) return project(shape, input, view);
      if (typeof input !== 'string') return;
      const ref = shape.slice(1);
      if (ref === 'source') return sources.get(view)?.get(input);
      if (ref === 'column') return columns.get(view)?.get(input);
      if (ref === 'origin') return columns.get(origins.get(view)?.get(own(data, 't')))?.get(input);
      if (ref === 'object') return E.get(input) ?? maps.V.get(input);
      return maps[ref].get(input);
    }
    const out = {};
    for (const [key, { cls, shape }] of Object.entries(REGISTER[kind])) {
      if (cls !== 'S') continue;
      const original = own(data, key);
      const projected = value(shape, kind === 'M' && original !== undefined && Object.hasOwn(top, key) ? top[key] : original);
      if (projected !== undefined) out[key] = projected;
    }
    return out;
  }
  return { payload: JSON.stringify(project('M', M)), aliasMap, sentText: new Set() };
}

module.exports = { build, REGISTER };
