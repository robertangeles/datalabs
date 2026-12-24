// Row-data fixture (K-NET-9, DR-5): a fake database driver spy whose rows hold distinctive ROW_ZZ_n values, and the structure-only model of that table.
// Any ROW_ZZ_ hit in an AI payload means row data leaked; spy.calls.length is the count of driver calls (must stay 0 during an assistant session).
const ROWS = [1, 2, 3].map(n => ({ id: n, val: 'ROW_ZZ_' + n }));
function createRowDataDriver() {
  const spy = { calls: [], rows: ROWS.map(r => ({ ...r })) };
  const log = (op, sql) => spy.calls.push({ op, sql });
  spy.connect = async () => { log('connect', ''); return { query: async sql => { log('query', String(sql)); return { rows: spy.rows.map(r => ({ ...r })) }; }, end: async () => log('end', '') }; };
  return spy;
}
const model = () => ({ v: 2, target: 'postgres', name: 'RowData', r: [], e: [{ id: 'rt', n: 'zz_t', x: 0, y: 0, a: [{ id: 'rt_id', n: 'id', t: 'INTEGER', pk: true, nn: true }, { id: 'rt_val', n: 'val', t: 'TEXT' }] }] });
module.exports = { ROWS, createRowDataDriver, model };
