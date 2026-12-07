// @ts-check
// PostgreSQL: versions and the logical-to-physical datatype mapping of each. Generated, then hand-edited only where its notes say.
// A cell is the physical type for the logical type of the same position in LOGICAL_LIST (typemap.js); {L} {P} {S} take the column's length, precision and scale ({L=18}: with that default).
(typeof PLAT !== 'undefined' ? PLAT : require('../platforms.js')).register({
  id: 'postgres', name: 'PostgreSQL', dialect: 'postgres', gen: true, flags: {tabs:['Storage']},
  maps: {
    'postgres-legacy': ['varchar[]', 'bigint', 'bit({L})', 'boolean', 'character({L})', 'int4', 'date', 'time(6) without time zone', 'time(6) with time zone', 'time(6)', 'decimal({P}, {S})', 'decimal({P}, {S})', 'double precision', 'float4', 'float4', 'float8', 'float4', 'point', 'point', 'char(10)', 'bytea', 'integer', 'interval', 'int8', 'json', 'json_boolean', 'json_integer', 'json_number', 'json_object', 'json_string({L})', 'text', 'pg_lsn', 'money', 'numeric({P}, {S})', 'char({L})', 'text', 'numeric({P}, {S})', 'numeric({P}, {S})', 'character varying({L})', 'jsonb', 'bytea', 'daterange', 'int4range', 'int8range', 'numrange', 'tsrange', 'tstzrange', 'real', 'varchar({L})', 'timestamp(6) with time zone', 'serial', 'timestamp(6)', 'smallint', 'numeric(10, 1)', 'text', 'time(6)', 'timestamp(6)', 'timestamptz(6)', 'timestamp(6) without time zone', 'int2', 'uuid', 'bit varying', 'varchar({L})', 'bytea', 'bit varying', 'xml'],
    'postgres-13-16': ['varchar[]', 'bigint', 'bit({L=18})', 'boolean', 'character({L=18})', 'int4', 'date', 'time(6) without time zone', 'time(6) with time zone', 'time(6)', 'decimal({P=10}, {S=0})', 'decimal({P=10}, {S=0})', 'double precision', 'float4', 'float4', 'float8', 'float4', 'point', 'point', 'char(10)', 'bytea', 'integer', 'interval', 'int8', 'json', 'json_boolean', 'json_integer', 'json_number', 'json_object', 'json_string({L=18})', 'text', 'pg_lsn', 'money', 'numeric({P=10}, {S=0})', 'char({L=18})', 'text', 'numeric({P=10}, {S=0})', 'numeric({P=10}, {S=0})', 'character varying({L=18})', 'jsonb', 'bytea', 'daterange', 'int4range', 'int8range', 'numrange', 'tsrange', 'tstzrange', 'real', 'varchar({L=18})', 'timestamp(6) with time zone', 'serial', 'timestamp(6)', 'smallint', 'numeric(10, 1)', 'text', 'time(6)', 'timestamp(6)', 'timestamptz(6)', 'timestamp(6) without time zone', 'int2', 'uuid', 'bit varying', 'varchar({L=18})', 'bytea', 'bit varying', 'xml'],
  },
  versions: [
    {name:'PostgreSQL 13.x-16.x',map:'postgres-13-16',def:true,legacy:'postgres-legacy'},
  ],
});
