// run: node test/platforms-cloud.test.js [--write] — the saved script file for one invented model (Alpha with owner shop, Beta, Gamma) on Databricks, Hive,
// Google BigQuery and Azure Synapse, with and without Generate Owner, byte for byte against test/golden/cloud (snapshots of our own output; --write regenerates them when the output changes on purpose).
const assert = require('assert'), fs = require('fs'), path = require('path');
const m = require('../model.js'), ddl = require('../ddl.js'), PL = require('../platforms.js');
const A = (id, n, t, o) => ({ id, n, t, ...(o || {}) }), role = (k, n) => ({ [k]: { action: 'role', name: n } });
function modelA(platform, version) {
  const M = { v: 2, target: PL.family(platform).dialect, platform, version, e: [
    { id: 'al', n: 'Alpha', sc: 'shop', x: 0, y: 0, a: [A('alid', 'alpha_id', 'INTEGER', { pk: true }), A('a1', 'a_char', 'CHAR(10)'), A('a2', 'a_num', 'NUMERIC(10,2)', { nn: true }), A('a3', 'a_ts', 'TIMESTAMP', { nn: true }), A('a4', 'a_txt', 'TEXT', { nn: true }), A('a5', 'a_bit', 'BIT')] },
    { id: 'be', n: 'Beta', x: 0, y: 0, a: [A('beid', 'beta_id', 'INTEGER', { pk: true })] }, { id: 'ga', n: 'Gamma', sc: 'shop', x: 0, y: 0, a: [A('gaid', 'gamma_id', 'INTEGER', { pk: true })] }], r: [], views: [] };
  m.addRel(M, 'al', 'be', { opt: true }); m.addRel(M, 'al', 'be', { opt: true, resolve: role('alid', 'alpha_alt') }); m.addRel(M, 'be', 'be', { opt: true, resolve: role('beid', 'beta_parent') }); m.addRel(M, 'be', 'ga', { ident: true });
  m.syncFks(M); return M;
}
const CASES = [['DBR_default', 'databricks', 'Databricks', {}], ['DBR_owner', 'databricks', 'Databricks', { owner: true }], ['DBR_off', 'databricks', 'Databricks', { pkName: false }], ['HV_default', 'hive', 'Hive 0.12-0.13', {}], ['HV_owner', 'hive', 'Hive 0.12-0.13', { owner: true }],
  ['BQ_default', 'bigquery', 'Google BigQuery', {}], ['BQ_owner', 'bigquery', 'Google BigQuery', { owner: true }], ['SYN_default', 'sqlserver', 'Microsoft Azure Synapse Analytics', {}], ['SYN_owner', 'sqlserver', 'Microsoft Azure Synapse Analytics', { owner: true }]];
for (const [code, fam, ver, opts] of CASES) {
  const M = modelA(fam, ver), file = path.join(__dirname, 'golden', 'cloud', code + '.sql'), got = ddl.scriptFile(ddl.sql(M, M.target, { banner: { project: 'A.model', when: 'W' }, ...opts }), M);
  if (process.argv.includes('--write')) fs.writeFileSync(file, got);
  assert.strictEqual(got, fs.readFileSync(file, 'utf8'), code);
}
console.log('platforms-cloud ok');
