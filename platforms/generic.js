// @ts-check
// Generic ODBC: versions and the logical-to-physical datatype mapping of each. Generated, then hand-edited only where its notes say.
// A cell is the physical type for the logical type of the same position in LOGICAL_LIST (typemap.js); {L} {P} {S} take the column's length, precision and scale ({L=18}: with that default).
// Generated (gen: true, dialect: the base SQL dialect whose writer the flags adjust: ddl.js): the flags below are this platform's; a flag a version's `ours` names is our own choice for it.
// the script never has a constraint name for a primary or foreign key, whatever the two Generate Constraint Name boxes say (pkName locked off, fkNoName).
// ri and colConstraint are only the defaults here, not locked (the Table Editor does have a Constraints tab).
(typeof PLAT !== 'undefined' ? PLAT : require('../platforms.js')).register({
  id: 'generic', name: 'Generic ODBC', dialect: 'postgres', gen: true, flags: {views:false,noInherit:true,ident:'none',bareCase:true,tsKw:'',tabs:[],fkNoName:true,gen:{ri:'none',colConstraint:false,tableCheck:false,pkName:false},lock:['pkName']},
  maps: {
    'generic': ['ARRAY', 'BIGINT', 'BIT VARYING({L=10})', 'BIT', 'CHAR({L=18})', 'INTEGER', 'DATE', 'TIME', 'TIMESTAMP', 'TIME', 'DECIMAL({P=10}, {S=0})', 'DECIMAL({P=10}, {S=0})', 'DOUBLE PRECISION', 'FLOAT(10)', 'FLOAT4', 'FLOAT8', 'FLOAT(10)', 'CHAR(10)', 'CHAR(10)', 'CHAR(10)', 'VARCHAR(100)', 'INTEGER', 'INTERVAL', 'INTEGER', 'JSON', 'BIT', 'INTEGER', 'FLOAT(10)', 'OBJECT', 'VARCHAR({L=10})', 'VARCHAR(100)', 'VARCHAR(10)', 'DECIMAL({P=10}, {S=0})', 'DECIMAL({P=10}, {S=0})', 'NATIONAL CHAR({L=10})', 'VARCHAR(10)', 'DECIMAL({P=10}, {S=0})', 'FLOAT(10)', 'NVARCHAR({L=10})', 'OBJECT', 'VARCHAR(10)', 'RANGEDATE', 'RANGEINT4', 'RANGEINT8', 'RANGENUMBER', 'RANGETIMESTAMP', 'RANGETIMESTAMPTZ', 'REAL(7)', 'VARCHAR({L=10})', 'TIMESTAMP', 'INTEGER', 'DATE', 'SMALLINT', 'DECIMAL(10, 0)', 'CHAR(10)', 'DATE', 'TIMESTAMP', 'TIMESTAMP WITH TIME ZONE', 'TIMESTAMP WITH TIME ZONE', 'SMALLINT', 'VARCHAR(10)', 'BIT VARYING({L=18})', 'VARCHAR({L=10})', 'BIT VARYING(20)', 'BIT VARYING', 'VARCHAR(10)'],
  },
  versions: [
    {name:'Generic DBMS',map:'generic'},
  ],
});
