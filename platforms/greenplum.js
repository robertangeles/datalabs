// @ts-check
// Greenplum: versions and the logical-to-physical datatype mapping of each. Generated, then hand-edited only where its notes say.
// A cell is the physical type for the logical type of the same position in LOGICAL_LIST (typemap.js); {L} {P} {S} take the column's length, precision and scale ({L=18}: with that default).
(typeof PLAT !== 'undefined' ? PLAT : require('../platforms.js')).register({
  id: 'greenplum', name: 'Greenplum', dialect: 'postgres', gen: true, flags: {bsEsc:true,ident:'none',tabs:['Storage','Distribution']},
  maps: {
    'greenplum-4': ['varchar(18)', 'int8', 'bit({L=18})', 'boolean', 'char({L=18})', 'int4', 'date', 'timestamp', 'timestamp', 'date', 'decimal({P=10}, {S=0})', 'decimal({P=10}, {S=0})', 'float8', 'float4', 'float4', 'float8', 'float4', 'char(10)', 'char(10)', 'char(10)', 'bytea', 'int4', 'interval', 'integer', 'varchar(18)', 'boolean', 'integer', 'numeric(10, 0)', 'varchar(18)', 'varchar({L=18})', 'text', 'varchar(18)', 'money', 'numeric({P=10}, {S=0})', 'char({L=18})', 'text', 'numeric({P=10}, {S=0})', 'numeric({P=10}, {S=0})', 'varchar({L=18})', 'varchar(18)', 'bytea', 'date', 'float4', 'float8', 'numeric(10, 0)', 'timestamp', 'timestamp', 'real', 'varchar({L=18})', 'timestamp', 'serial', 'timestamp', 'int2', 'numeric(10, 1)', 'text', 'time', 'timestamp', 'timestamp', 'timestamp', 'int2', 'bit(16)', 'bytea', 'varchar({L=18})', 'bytea', 'bytea', 'varchar(10)'],
  },
  versions: [
    {name:'Greenplum 4.x',map:'greenplum-4'},
  ],
});
