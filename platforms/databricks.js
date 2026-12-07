// @ts-check
// Databricks: versions and the logical-to-physical datatype mapping of each. Generated, then hand-edited only where noted.
// A cell is the physical type for the logical type of the same position in LOGICAL_LIST (typemap.js); {L} {P} {S} take the column's length, precision and scale ({L=18}: with that default).
(typeof PLAT !== 'undefined' ? PLAT : require('../platforms.js')).register({
  id: 'databricks', name: 'Databricks', dialect: 'databricks', gen: true,
  maps: {
    'databricks-legacy': ['string', 'bigint', 'binary', 'boolean', 'string', null, 'date', 'timestamp', 'timestamp', null, 'decimal({P}, {S})', null, 'double', 'float', 'float', 'float', null, null, null, null, 'binary', 'int', 'interval', null, 'string', null, null, null, null, null, 'string', null, 'decimal({P}, {S})', null, 'string', 'map', 'decimal({P}, {S})', null, 'string', 'struct<>', null, null, null, null, null, null, null, 'float', null, null, 'int', null, 'smallint', null, 'string', 'timestamp', 'timestamp', 'timestamp', null, 'tinyint', 'string', 'binary', 'string', 'string', null, 'string'],
    'databricks': ['string', 'bigint', 'binary', 'boolean', 'string', 'int', 'date', 'timestamp', 'timestamp', 'timestamp', 'decimal({P=10}, {S=0})', 'decimal({P=10}, {S=0})', 'double', 'float', 'float', 'float', 'float', 'string', 'string', 'string', 'binary', 'int', 'interval', 'int', 'string', 'boolean', 'int', 'float', 'struct', 'string', 'string', 'string', 'decimal({P=10}, {S=0})', 'decimal({P=10}, {S=0})', 'string', 'map', 'decimal({P=10}, {S=0})', 'decimal({P=10}, {S=0})', 'string', 'struct<>', 'binary', 'date', 'int', 'int', 'decimal(10, 0)', 'timestamp', 'timestamp', 'float', 'string', 'binary', 'int', 'timestamp_ntz', 'smallint', 'float', 'string', 'timestamp', 'timestamp', 'timestamp', 'timestamp', 'tinyint', 'string', 'binary', 'string', 'string', 'binary', 'string'],
  },
  versions: [
    {name:'Databricks',map:'databricks',def:true,legacy:'databricks-legacy'},
  ],
});
