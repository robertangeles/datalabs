// @ts-check
// Firebird: versions and the logical-to-physical datatype mapping of each.
// A cell is the physical type for the logical type of the same position in LOGICAL_LIST (typemap.js); {L} {P} {S} take the column's length, precision and scale ({L=18}: with that default).
// Generated (gen: true, dialect: the base SQL dialect whose writer the flags adjust: ddl.js): the flags below are this platform's.
(typeof PLAT !== 'undefined' ? PLAT : require('../platforms.js')).register({
  id: 'firebird', name: 'Firebird', dialect: 'postgres', gen: true, flags: {quoteAll:true,noInherit:true,ident:'none',conBare:true,blk:true,tsKw:'',tabs:['Storage']},
  maps: {
    'firebird-2': ['VARCHAR(18)', 'NUMERIC(18, 0)', 'BLOB', 'BOOLEAN', 'CHAR({L=18})', 'INTEGER', 'DATE', 'DATE', 'TIMESTAMP', 'DATE', 'DECIMAL({P=8}, {S=2})', 'DECIMAL({P=8}, {S=2})', 'DOUBLE PRECISION', 'FLOAT', 'FLOAT', 'FLOAT', 'FLOAT', 'CHAR(10)', 'CHAR(10)', 'CHAR(10)', 'BLOB', 'INTEGER', 'DATE', 'INTEGER', 'VARCHAR(18)', 'BOOLEAN', 'INTEGER', 'NUMERIC(9, 0)', 'VARCHAR(18)', 'VARCHAR({L=18})', 'BLOB', 'VARCHAR(18)', 'NUMERIC({P=15}, {S=4})', 'NUMERIC({P=15}, {S=4})', 'NCHAR({L=18})', 'BLOB', 'NUMERIC({P=9}, {S=0})', 'NUMERIC({P=9}, {S=0})', 'NCHAR VARYING({L=18})', 'VARCHAR(18)', 'BLOB', 'DATE', 'INTEGER', 'NUMERIC(9, 0)', 'NUMERIC(9, 0)', 'TIMESTAMP', 'TIMESTAMP', 'FLOAT', 'VARCHAR({L=18})', 'TIMESTAMP', 'INTEGER', 'DATE', 'SMALLINT', 'NUMERIC(10, 4)', 'BLOB', 'TIME', 'TIMESTAMP', 'TIMESTAMP', 'TIMESTAMP', 'SMALLINT', 'BLOB', 'BLOB', 'VARCHAR({L=18})', 'BLOB', 'BLOB', 'BLOB'],
  },
  versions: [
    {name:'Firebird 2.x',map:'firebird-2'},
  ],
});
