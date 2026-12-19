// @ts-check
// MySQL: versions and the logical-to-physical datatype mapping of each.
// A cell is the physical type for the logical type of the same position in LOGICAL_LIST (typemap.js); {L} {P} {S} take the column's length, precision and scale ({L=18}: with that default).
(typeof PLAT !== 'undefined' ? PLAT : require('../platforms.js')).register({
  id: 'mysql', name: 'MySQL', dialect: 'mysql', gen: true, flags: {views:false,tabs:['Properties']},
  maps: {
    'mysql-legacy': ['ARRAY', 'BIGINT', 'BINARY({L})', 'BIT(1)', 'CHAR({L})', null, 'DATE', 'DATETIME', 'DATETIME', null, 'DECIMAL({P}, {S})', null, 'DOUBLE(18, 0)', 'FLOAT(8, 0)', 'FLOAT4', 'FLOAT8', null, null, null, null, 'LONGBLOB', 'INT', 'DATETIME', null, 'JSON', null, null, null, null, null, 'TEXT', null, 'DECIMAL({P}, {S})', null, 'NATIONAL CHAR({L})', 'LONGTEXT', 'DECIMAL({P}, {S})', null, 'NATIONAL VARCHAR({L})', 'OBJECT', null, null, null, null, null, null, null, 'FLOAT(7)', null, null, 'INT', null, 'SMALLINT', null, 'TEXT', 'TIME', 'DATETIME', 'DATETIME', null, 'TINYINT', 'BINARY(16)', 'VARBINARY({L})', 'VARCHAR({L})', 'BINARY(20)', null, 'LONGBLOB'],
    'mysql-8': ['ARRAY', 'BIGINT', 'BINARY({L=10})', 'BIT(1)', 'CHAR({L=10})', 'INT', 'DATE', 'DATETIME(6)', 'DATETIME(6)', 'DATETIME(6)', 'DECIMAL({P=10}, {S=0})', 'DECIMAL({P=10}, {S=0})', 'DOUBLE(18, 0)', 'FLOAT(8, 0)', 'FLOAT4', 'FLOAT8', 'FLOAT(8, 0)', 'CHAR(10)', 'CHAR(10)', 'CHAR(10)', 'LONGBLOB', 'INT', 'DATETIME', 'INT', 'JSON', 'BIT(1)', 'INT', 'FLOAT(8, 0)', 'OBJECT', 'CHAR({L=10})', 'TEXT', 'VARCHAR(18)', 'DECIMAL({P=19}, {S=2})', 'DECIMAL({P=19}, {S=2})', 'NATIONAL CHAR({L=10})', 'LONGTEXT', 'DECIMAL({P=10}, {S=2})', 'DECIMAL({P=10}, {S=2})', 'NATIONAL VARCHAR({L=18})', 'OBJECT', 'BLOB', 'RANGEDATE', 'RANGEINT4', 'RANGEINT8', 'RANGENUMBER', 'RANGETIMESTAMP', 'RANGETIMESTAMPTZ', 'FLOAT(7)', 'VARCHAR({L=18})', 'TIMESTAMP', 'INT', 'DATETIME', 'SMALLINT', 'DECIMAL(7, 2)', 'TEXT', 'TIME', 'DATETIME(6)', 'DATETIME(6)', 'TIMESTAMP(6)', 'TINYINT', 'BINARY(16)', 'VARBINARY({L=18})', 'VARCHAR({L=18})', 'BINARY(20)', 'VARBINARY(18)', 'LONGBLOB'],
  },
  // Time zones (datagov t_f2db2d15, test/tz-mapping.test.js): MySQL has no offset type. Zone-less date-times are DATETIME(6) (wall clock, microseconds). TIMESTAMPTZ and DATETIMEOFFSET are DATETIME(6)
  // holding UTC by convention (every writer's session time_zone '+00:00'; TIMESTAMP's range ends in 2038), and lint says so (info). TIMESTAMP LOCAL TZ is TIMESTAMP(6): session-zone conversion is its meaning (lint: the 2038 range).
  // Cells a real server refuses (see platforms.js `rejects`): the MySQL 8.x cells that are null in the grid, written as typed, which no MySQL knows (test/mysql.engine.js). The legacy grid (mysql-legacy) was not run: it lists none.
  rejects: {
    'mysql-8': ['ARRAY', 'JSON_OBJECT', 'OBJECT', 'RANGEDATE', 'RANGEINT4', 'RANGEINT8', 'RANGENUMBER', 'RANGETIMESTAMP', 'RANGETIMESTAMPTZ'],
  },
  versions: [
    {name:'MySQL 8.x',map:'mysql-8',def:true,legacy:'mysql-legacy'},
  ],
});
