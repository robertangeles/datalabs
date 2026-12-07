// @ts-check
// Google BigQuery: versions and the logical-to-physical datatype mapping of each.
// A cell is the physical type for the logical type of the same position in LOGICAL_LIST (typemap.js); {L} {P} {S} take the column's length, precision and scale ({L=18}: with that default).
// Generated (gen: true, dialect: the base SQL dialect whose writer the flags adjust: ddl.js): the flags below are this platform's.
// No PK name by default (BigQuery has none), no UNIQUE constraint or unique index, no referential actions or comments, backslash escapes in quoted names, a search index only for non-unique indexes.
(typeof PLAT !== 'undefined' ? PLAT : require('../platforms.js')).register({
  id: 'bigquery', name: 'Google BigQuery', dialect: 'postgres', gen: true, flags: {bsEsc:true,bsQuote:true,noInherit:true,ident:'none',bareCase:true,qs:'bq',blk:true,tsKw:'',riAct:['',''],noComments:true,pkTail:' NOT ENFORCED',fkTail:'  NOT ENFORCED',fkNoName:true,idxFmt:'bigquery',dropIdx:'on',friendlyName:true,gen:{colConstraint:false,tableCheck:false,uk:'none',pkName:false},lock:['colConstraint','tableCheck','uk'],tabs:['Storage','Clustering']},
  maps: {
    'bigquery': ['STRING', 'INTEGER', 'BYTES({L=18})', 'BOOL', 'STRING({L=18})', 'INTEGER', 'DATE', 'DATETIME', 'DATETIME(7)', 'DATETIME', 'NUMERIC({P=8}, {S=2})', 'NUMERIC({P=8}, {S=2})', 'FLOAT', 'FLOAT', 'FLOAT', 'FLOAT', 'FLOAT', 'GEOGRAPHY', 'GEOGRAPHY', 'STRING', 'BYTES', 'INTEGER', 'DATETIME', 'INTEGER', 'JSON', 'BOOLEAN', 'INTEGER', 'BIGNUMERIC(9)', 'RECORD', 'STRING({L=18})', 'STRING', 'STRING(18)', 'NUMERIC({P=19}, {S=2})', 'NUMERIC', 'STRING({L=18})', 'STRING', 'BIGNUMERIC({P=9}, {S=0})', 'BIGNUMERIC({P=9}, {S=0})', 'STRING({L=18})', 'RECORD', 'BYTES', 'DATE', 'INTEGER', 'INTEGER', 'NUMERIC', 'TIMESTAMP', 'TIMESTAMP', 'FLOAT', 'STRING({L=18})', 'BYTES', 'INTEGER', 'DATETIME', 'INTEGER', 'NUMERIC', 'STRING', 'TIME', 'TIMESTAMP', 'TIMESTAMP', 'TIMESTAMP', 'INTEGER', 'STRING', 'BYTES({L=18})', 'STRING({L=18})', 'STRING', 'BYTES', 'STRING'],
  },
  versions: [
    {name:'Google BigQuery',map:'bigquery'},
  ],
});
