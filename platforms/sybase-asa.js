// @ts-check
// Sybase SQL Anywhere: versions and the logical-to-physical datatype mapping of each.
// A cell is the physical type for the logical type of the same position in LOGICAL_LIST (typemap.js); {L} {P} {S} take the column's length, precision and scale ({L=18}: with that default).
(typeof PLAT !== 'undefined' ? PLAT : require('../platforms.js')).register({
  id: 'sybase-asa', name: 'Sybase SQL Anywhere', dialect: 'postgres', gen: true, flags: {bareCase:true,noInherit:true,ident:'sybase',tsKw:'IN',dropIdx:'dotted',gen:{delim:'go'},tabs:['Storage','Dependencies']},
  maps: {
    'sybase-asa-iq-16': ['varchar(18)', 'bigint', 'binary({L=18})', 'bit', 'char({L=18})', 'integer', 'date', 'date', 'timestamp', 'date', 'decimal({P=8}, {S=2})', 'decimal({P=8}, {S=2})', 'double', 'float', 'float', 'float', 'float', 'char(10)', 'char(10)', 'char(10)', 'long binary', 'integer', 'date', 'integer', 'varchar(18)', 'binary(18)', 'integer', 'numeric(9, 0)', 'varchar(18)', 'varchar({L=18})', 'long varchar', 'varchar(18)', 'numeric({P=20}, {S=4})', 'numeric({P=20}, {S=4})', 'char({L=18})', 'long varchar', 'numeric({P=9}, {S=0})', 'numeric({P=9}, {S=0})', 'varchar({L=18})', 'varchar(18)', 'long binary', 'date', 'integer', 'bigint', 'numeric(9, 0)', 'timestamp', 'timestamp', 'real', 'varchar({L=18})', 'timestamp', 'integer', 'date', 'smallint', 'numeric(10, 4)', 'long varchar', 'time', 'timestamp', 'timestamp', 'timestamp', 'tinyint', 'binary(16)', 'varbinary({L=18})', 'varchar({L=18})', 'binary(20)', 'varbinary(18)', 'long varchar'],
  },
  versions: [
    {name:'Sybase Adaptive Server IQ 16',map:'sybase-asa-iq-16'},
  ],
});
