// The page loads the SQL-generation scripts as plain <script> tags sharing one global scope; Node loads them through require.
// These are the names the // @ts-check files read from that scope, typed from the module that owns each one.
type PageModel = typeof import('../model.js');
type PageDdl = typeof import('../ddl.js');
type PageTypemap = typeof import('../typemap.js');

declare const PLAT: typeof import('../platforms.js');
declare const DN: typeof import('../denormalize.js');
declare const DDO: typeof import('../dictionary.js');
declare const NSTD: typeof import('../namingstd.js');

// typemap.js
declare const LOGICAL_LIST: PageTypemap['LOGICAL_LIST'];
declare const logicalName: PageTypemap['logicalName'];
declare const logicalOf: PageTypemap['logicalOf'];
declare const mapLogical: PageTypemap['mapLogical'];
declare const identityType: PageTypemap['identityType'];

// ddl.js
declare const materialize: PageDdl['materialize'];
declare const DIALECTS: PageDdl['DIALECTS'];
declare const PLATFORM: PageDdl['PLATFORM'];
declare const tname: PageDdl['tname'];
declare const cname: PageDdl['cname'];
declare const fkNameIn: PageDdl['fkNameIn'];
declare const physName: PageDdl['physName'];

// model.js
declare const activatePhysical: PageModel['activatePhysical'];
declare const activeView: PageModel['activeView'];
declare const addPhysical: PageModel['addPhysical'];
declare const aiCopyHoldback: PageModel['aiCopyHoldback'];
declare const attr: PageModel['attr'];
declare const colNameFor: PageModel['colNameFor'];
declare const CONTROL: PageModel['CONTROL'];
declare const delEntity: PageModel['delEntity'];
declare const delView: PageModel['delView'];
declare const domainOf: PageModel['domainOf'];
declare const ensurePhysical: PageModel['ensurePhysical'];
declare const ent: PageModel['ent'];
declare const fkCols: PageModel['fkCols'];
declare const fkLinks: PageModel['fkLinks'];
declare const fkNul: PageModel['fkNul'];
declare const isStructured: PageModel['isStructured'];
declare const joinClientLines: PageModel['joinClientLines'];
declare const linkOf: PageModel['linkOf'];
declare const mountOwned: PageModel['mountOwned'];
declare const numberObjects: PageModel['numberObjects'];
declare const ownedProblem: PageModel['ownedProblem'];
declare const ownedSources: PageModel['ownedSources'];
declare const physicalView: PageModel['physicalView'];
declare const rawProblems: PageModel['rawProblems'];
declare const relFkPairs: PageModel['relFkPairs'];
declare const resolveNM: PageModel['resolveNM'];
declare const root: PageModel['root'];
declare const rootOf: PageModel['rootOf'];
declare const separatorLine: PageModel['separatorLine'];
declare const setFkCol: PageModel['setFkCol'];
declare const syncFks: PageModel['syncFks'];
declare const tableNameFor: PageModel['tableNameFor'];
declare const termText: PageModel['termText'];
declare const typeSrc: PageModel['typeSrc'];
declare const udtOf: PageModel['udtOf'];
declare const uid: PageModel['uid'];
declare const validate: PageModel['validate'];
declare const viewById: PageModel['viewById'];
