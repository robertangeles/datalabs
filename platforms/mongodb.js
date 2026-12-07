// @ts-check
// MongoDB: versions and the logical-to-physical datatype mapping of each.
// A cell is the physical type for the logical type of the same position in LOGICAL_LIST (typemap.js); {L} {P} {S} take the column's length, precision and scale ({L=18}: with that default).
// Not generated: gen is false, so this family is listed but cannot be chosen as a physical model's platform; why says so in the wizard's tooltip.
(typeof PLAT !== 'undefined' ? PLAT : require('../platforms.js')).register({
  id: 'mongodb', name: 'MongoDB', dialect: null, wizardOnly: true, gen: false, why: "Not available: MongoDB output is not built in this version.",
  maps: {
    'mongodb-4': ['Array', 'MaxKey', 'BinData', 'Bool', 'String({L=18})', 'NumberDouble', 'Date', 'Date', 'Date', 'Date', 'NumberDouble', 'NumberDouble', 'NumberDouble', 'NumberDouble', 'NumberDouble', 'NumberDouble', 'NumberDouble', 'String(18)', 'String(18)', 'OID', 'Symbol', 'NumberInt', 'NumberDouble', 'NumberInt', 'String(18)', 'Bool', 'NumberInt', 'NumberLong', 'Object', 'String({L=18})', 'Code', 'CodeWScope', 'String(18)', 'String(18)', 'String({L=18})', 'RegEx', 'NumberDouble', 'NumberLong', 'String({L=18})', 'Object', 'Symbol', 'Date', 'NumberInt', 'NumberInt', 'NumberDouble', 'Timestamp', 'Timestamp', 'NumberDouble', 'DBRef', 'OID', 'NumberInt', 'Date', 'MinKey', 'NumberDouble', 'RegEx', 'Date', 'Timestamp', 'Timestamp', 'Timestamp', 'NumberInt', 'OID', 'Array', 'String({L=18})', 'Object', 'Array', 'String(18)'],
  },
  versions: [
    {name:'MongoDB 4.x',map:'mongodb-4'},
  ],
});
