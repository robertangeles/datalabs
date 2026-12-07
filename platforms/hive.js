// @ts-check
// Hive: versions and the logical-to-physical datatype mapping of each.
// A cell is the physical type for the logical type of the same position in LOGICAL_LIST (typemap.js); {L} {P} {S} take the column's length, precision and scale ({L=18}: with that default).
// Generated (gen: true, dialect: the base SQL dialect whose writer the flags adjust: ddl.js): the flags below are this platform's.
// No PRIMARY KEY, FOREIGN KEY, UNIQUE or CHECK clause (the Table Editor has no Foreign Keys or Constraints tab): each primary key becomes an index (pkIndex 'always'). No comments, no column default check.
(typeof PLAT !== 'undefined' ? PLAT : require('../platforms.js')).register({
  id: 'hive', name: 'Hive', dialect: 'postgres', gen: true, flags: {bsEsc:true,bsQuote:true,views:false,noInherit:true,ident:'none',bareCase:true,qs:'bt',tsKw:'',riAct:['',''],noComments:true,pkIndex:'always',tblEnd:'\n',idxFmt:'hive',dropIdx:'on',gen:{pk:'none',ri:'none',uk:'none',colConstraint:false,tableCheck:false},lock:['pk','ri','uk','colConstraint','tableCheck'],tabs:['Storage','Bucketing','Skewed By']},
  maps: {
    'hive-0.12': ['VARCHAR(10)', 'BIGINT', 'BINARY', 'BOOLEAN', 'CHAR({L=10})', 'INT', 'DATE', 'DATE', 'TIMESTAMP', 'DATE', 'DECIMAL({P=10}, {S=2})', 'DECIMAL', 'DOUBLE', 'FLOAT', 'FLOAT', 'FLOAT', 'FLOAT', 'STRING', 'STRING', 'STRING', 'STRING', 'INT', 'TIMESTAMP', 'INT', 'VARCHAR(10)', 'BOOLEAN', 'INT', 'FLOAT', 'VARCHAR(10)', 'VARCHAR({L=10})', 'STRING', 'STRING', 'DECIMAL', 'DECIMAL', 'STRING', 'STRING', 'DECIMAL', 'DECIMAL', 'STRING', 'VARCHAR(10)', 'STRING', 'DATE', 'INT', 'BIGINT', 'DECIMAL(10, 2)', 'TIMESTAMP', 'TIMESTAMP', 'FLOAT', 'STRING', 'TIMESTAMP', 'INT', 'DATE', 'SMALLINT', 'FLOAT', 'STRING', 'TIMESTAMP', 'TIMESTAMP', 'TIMESTAMP', 'TIMESTAMP', 'TINYINT', 'STRING', 'STRING', 'VARCHAR({L=10})', 'STRING', 'STRING', 'STRING'],
  },
  versions: [
    {name:'Hive 0.12-0.13',map:'hive-0.12'},
  ],
});
