// @ts-check
// Teradata: versions and the logical-to-physical datatype mapping of each. Generated, then hand-edited only where its notes say.
// A cell is the physical type for the logical type of the same position in LOGICAL_LIST (typemap.js); {L} {P} {S} take the column's length, precision and scale ({L=18}: with that default).
(typeof PLAT !== 'undefined' ? PLAT : require('../platforms.js')).register({
  id: 'teradata', name: 'Teradata', dialect: 'postgres', gen: true, flags: {bareCase:true,noInherit:true,identNN:true,ident:'teradata',idxFmt:'teradata',tableHead:', \n    NO FALLBACK ',tsKw:'',riAct:['',''],dropIdx:'on',tabs:['Storage']},
  maps: {
    'teradata-15': ['VARCHAR(8)', 'BIGINT', 'BYTE({L=18})', 'BYTEINT', 'CHAR({L=18})', 'INTEGER', 'DATE', 'DATE', 'TIMESTAMP', 'DATE', 'DECIMAL({P=8}, {S=2})', 'DECIMAL({P=8}, {S=2})', 'FLOAT', 'FLOAT(8)', 'FLOAT', 'FLOAT', 'FLOAT(8)', 'CHAR(10)', 'ST_GEOMETRY', 'CHAR(10)', 'VARCHAR', 'INTEGER', 'INTERVAL', 'INTEGER', 'JSON', 'BYTEINT', 'INTEGER', 'NUMBER(0)', 'VARCHAR(8)', 'VARCHAR({L=8})', 'VARCHAR', 'JSON(32000)', 'DECIMAL({P=20}, {S=4})', 'DECIMAL({P=20}, {S=4})', 'CHAR({L=18})', 'CLOB(1M)', 'NUMBER({P}, {S})', 'DECIMAL({P=9}, {S=0})', 'VARCHAR({L=18})', 'VARCHAR(8)', 'VARGRAPHIC(18)', 'DATE', 'INTEGER', 'BIGINT', 'NUMBER(0)', 'TIMESTAMP', 'TIMESTAMP', 'FLOAT(8)', 'DECIMAL({L=18})', 'TIMESTAMP(6)', 'INTEGER', 'DATE', 'SMALLINT', 'DECIMAL(10, 4)', 'CLOB(1M)', 'TIME(6)', 'TIMESTAMP(6)', 'TIMESTAMP', 'TIMESTAMP', 'BYTEINT', 'INTEGER', 'BLOB', 'VARCHAR({L=8})', 'VARBYTE(20)', 'BLOB', 'XML'],
  },
  versions: [
    {name:'Teradata 15.x',map:'teradata-15'},
  ],
});
