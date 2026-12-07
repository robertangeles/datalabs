// @ts-check
// Amazon Redshift: versions and the logical-to-physical datatype mapping of each. Generated, then hand-edited only where its notes say.
// A cell is the physical type for the logical type of the same position in LOGICAL_LIST (typemap.js); {L} {P} {S} take the column's length, precision and scale ({L=18}: with that default).
(typeof PLAT !== 'undefined' ? PLAT : require('../platforms.js')).register({
  id: 'redshift', name: 'Amazon Redshift', dialect: 'postgres', gen: true, flags: {bsEsc:true,quoteCons:true,noInherit:true,ident:'redshift',identNN:true,gen:{idxCreate:false,colConstraint:false,tableCheck:false},lock:['idxCreate','colConstraint','tableCheck'],tabs:['Distribution','Sort','Permissions']},
  maps: {
    'redshift': ['varchar(18)', 'bigint', 'varchar({L=18})', 'boolean', 'char({L=10})', 'int8', 'date', 'timestamp', 'timestamptz', 'date', 'decimal({P=10}, {S=0})', 'float8({P=10}, {S=0})', 'double precision', 'float', 'float4', 'float8', 'float4', 'char(10)', 'char(10)', 'char(10)', 'varchar(18)', 'integer', 'bigint', 'int', 'varchar(18)', 'boolean', 'int', 'numeric(10, 0)', 'varchar(18)', 'varchar({L=18})', 'varchar(18)', 'varchar(18)', 'real', 'real({P=10}, {S=0})', 'nchar({L=10})', 'varchar(18)', 'numeric({P=10}, {S=0})', 'numeric({P=10}, {S=0})', 'nvarchar({L=18})', 'varchar(18)', 'varchar(18)', 'date', 'integer', 'bigint', 'numeric(10, 0)', 'timestamp', 'timestamptz', 'real', 'varchar({L=18})', 'timestamptz', 'int4', 'timestamp', 'smallint', 'real(10, 1)', 'text', 'timestamptz', 'timestamp', 'timestamptz', 'timestamptz', 'int2', 'varchar', 'varchar({L=18})', 'varchar({L=18})', 'varchar', 'varchar', 'varchar(18)'],
  },
  versions: [
    {name:'Amazon Redshift',map:'redshift',def:true},
  ],
});
