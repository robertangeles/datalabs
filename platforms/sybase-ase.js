// @ts-check
// Sybase SQL Server System: versions and the logical-to-physical datatype mapping of each.
// A cell is the physical type for the logical type of the same position in LOGICAL_LIST (typemap.js); {L} {P} {S} take the column's length, precision and scale ({L=18}: with that default).
(typeof PLAT !== 'undefined' ? PLAT : require('../platforms.js')).register({
  id: 'sybase-ase', name: 'Sybase SQL Server System', dialect: 'sqlserver', gen: true, flags: {ident:'sybase',sysindexes:true,goTight:true,bitNotNull:true,noPrincipals:true,noComments:true,riAct:['',''],dropIdx:'dotted',gen:{udts:false},lock:['udts'],tabs:['Storage','Partitions','Permissions']},
  maps: {
    'sybase-ase-15': ['ARRAY', 'bigint', 'binary({L=18})', 'bit', 'char({L=18})', 'int', 'date', 'datetime', 'datetime', 'datetime', 'decimal({P=8}, {S=2})', 'decimal({P=8}, {S=2})', 'double precision', 'float', 'FLOAT4', 'FLOAT8', 'float', 'char(10)', 'char(10)', 'char(10)', 'image', 'int', 'datetime', 'int', 'JSON', 'binary(18)', 'int', 'numeric(9, 0)', 'OBJECT', 'varchar({L=18})', 'text', 'varchar(18)', 'money', 'money', 'nchar({L=18})', 'text', 'numeric({P=9}, {S=0})', 'numeric({P=9}, {S=0})', 'nvarchar({L=18})', 'OBJECT', 'image', 'RANGEDATE', 'RANGEINT4', 'RANGEINT8', 'RANGENUMBER', 'RANGETIMESTAMP', 'RANGETIMESTAMPTZ', 'real', 'varchar({L=18})', 'timestamp', 'int', 'smalldatetime', 'smallint', 'smallmoney', 'text', 'time', 'timestamp', 'datetime', 'datetime', 'tinyint', 'binary(16)', 'varbinary({L=18})', 'varchar({L=18})', 'binary(20)', 'varbinary(18)', 'text'],
  },
  versions: [
    {name:'Sybase ASE 15',map:'sybase-ase-15'},
  ],
});
