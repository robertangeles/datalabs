// Oracle storage and partition clauses: the Table Editor's DDL tab text (Oracle 19c); invented names.
const assert = require('assert'), D = require('../ddl.js');
const model = st => ({ v: 2, target: 'oracle', views: [], r: [], e: [{ id: 'c', n: 'Account', x: 0, y: 0, a: [{ id: 'a', n: 'Id', t: 'INTEGER', pk: true }], ...(st ? { st } : {}) }] });
const tail = t => t.slice(t.indexOf('\n)') + 1);
// defaults: the DDL tab shows them, the script does not
assert.strictEqual(tail(D.tableDdl(model(), 'c', 'oracle')), ')\nLOGGING\nNOPARALLEL\nNOCACHE\nNOCOMPRESS\n;\n');
assert.ok(D.tableDdl(model(), 'c', 'oracle').includes('PRIMARY KEY (Id)\n    USING INDEX\n        LOGGING\n)'));
assert.ok(!/LOGGING|USING INDEX/.test(D.sql(model(), 'oracle')), 'the script writes none of them by default');
// the Storage fields
const set = { ora: { pctFree: 10, pctUsed: 40, iniTrans: 2, initExt: 64, cache: true, nolog: true, rowMove: true } };
assert.strictEqual(tail(D.tableDdl(model(set), 'c', 'oracle')), ')\nPCTFREE 10\nPCTUSED 40\nINITRANS 2\nNOLOGGING\nNOPARALLEL\nSTORAGE(INITIAL 64K\n    )\nCACHE\nENABLE ROW MOVEMENT\nNOCOMPRESS\n;\n');
assert.ok(D.sql(model(set), 'oracle').includes(')\nPCTFREE 10\nPCTUSED 40\nINITRANS 2\nNOLOGGING\nNOPARALLEL\nSTORAGE(INITIAL 64K'), 'once set, the script writes them too');
assert.ok(!/PCTFREE/.test(D.sql(model({ ora: { temp: true } }), 'oracle')), 'a setting that is not written does not switch the clauses on');
// partitions: RANGE, key Id, partition p1 high value 100
const pt = { ora: { rowMove: true }, pt: { ty: 'RANGE', cols: ['a'], rows: [{ n: 'p1', v: '100' }] } };
assert.ok(D.tableDdl(model(pt), 'c', 'oracle').includes('ENABLE ROW MOVEMENT\nPARTITION BY RANGE (Id)(\nPARTITION p1\nVALUES LESS THAN (100)\nLOGGING\nSTORAGE(MAXEXTENTS UNLIMITED\n    )\n)\nNOCOMPRESS\n;'));
assert.ok(!/PARTITION BY/.test(D.tableDdl(model({ pt: { ty: 'HASH', cols: ['a'], rows: [{ n: 'p1', v: '1' }] } }), 'c', 'oracle')), 'only RANGE is written');
// other dialects are unchanged
assert.ok(!/PCTFREE|NOLOGGING/.test(D.sql({ ...model(set), target: 'postgres' }, 'postgres')));
console.log('oracle-storage ok');
