// @ts-check
// Snowflake: versions and the logical-to-physical datatype mapping of each. Generated, then hand-edited only where noted.
// A cell is the physical type for the logical type of the same position in LOGICAL_LIST (typemap.js); {L} {P} {S} take the column's length, precision and scale ({L=18}: with that default).
(typeof PLAT !== 'undefined' ? PLAT : require('../platforms.js')).register({
  id: 'snowflake', name: 'Snowflake', dialect: 'snowflake', gen: true,
  maps: {
    'snowflake-legacy': ['ARRAY', 'BIGINT', 'BINARY({L})', 'BOOLEAN', 'CHAR({L})', null, 'DATE', 'DATETIME', 'TIMESTAMP_NTZ', null, 'DECIMAL({P}, {S})', null, 'DOUBLE PRECISION', 'FLOAT', 'FLOAT4', 'FLOAT8', null, null, null, null, 'VARBINARY', 'INTEGER', 'BIGINT', null, 'VARCHAR({L})', null, null, null, null, null, 'VARCHAR({L})', null, 'REAL', null, 'CHARACTER({L})', 'VARCHAR({L})', 'NUMBER({P}, {S})', null, 'STRING({L})', 'OBJECT', null, null, null, null, null, null, null, 'REAL', null, null, 'INT IDENTITY(1,1)', null, 'SMALLINT', null, 'TEXT({L})', 'TIME', 'TIMESTAMP', 'TIMESTAMP_TZ', null, 'SMALLINT', 'VARCHAR({L})', 'VARBINARY', 'VARCHAR({L})', 'VARIANT', null, 'VARCHAR({L})'],
    'snowflake': ['ARRAY', 'BIGINT', 'BINARY({L=18})', 'BOOLEAN', 'CHAR({L=18})', 'NUMBER', 'DATE', 'DATETIME', 'TIMESTAMP_NTZ', 'DATETIME', 'DECIMAL({P=10}, {S=0})', 'FLOAT8', 'DOUBLE PRECISION', 'FLOAT', 'FLOAT4', 'FLOAT8', 'DOUBLE', 'GEOGRAPHY', 'CHAR(10)', 'CHAR(10)', 'VARBINARY', 'INTEGER', 'BIGINT', 'INTEGER', 'VARCHAR({L=18})', 'JSON_BOOLEAN', 'JSON_INTEGER', 'JSON_NUMBER', 'JSON_OBJECT', 'JSON_STRING({L=18})', 'VARCHAR({L=18})', 'VARCHAR(18)', 'REAL', 'REAL', 'CHARACTER({L=18})', 'VARCHAR({L=18})', 'NUMBER({P=10}, {S=0})', 'NUMERIC({P=10}, {S=0})', 'STRING({L=18})', 'OBJECT', 'VARCHAR(18)', 'DATE', 'INTEGER', 'INTEGER', 'NUMBER(10, 0)', 'TIMESTAMP', 'TIMESTAMP_TZ', 'REAL', 'VARCHAR({L=18})', 'NUMERIC(10, 0)', 'INT IDENTITY(1,1)', 'TIMESTAMP_LTZ', 'SMALLINT', 'REAL(1)', 'TEXT({L=18})', 'TIME', 'TIMESTAMP', 'TIMESTAMP_TZ', 'TIMESTAMP_LTZ', 'SMALLINT', 'VARCHAR({L=18})', 'VARBINARY', 'VARCHAR({L=18})', 'VARIANT', 'VARBINARY', 'VARCHAR({L=18})'],
  },
  versions: [
    {name:'Snowflake',map:'snowflake',def:true,legacy:'snowflake-legacy'},
  ],
});
