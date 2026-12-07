// @ts-check
// JSON Instance: versions and the logical-to-physical datatype mapping of each. Generated, then hand-edited only where its notes say.
// A cell is the physical type for the logical type of the same position in LOGICAL_LIST (typemap.js); {L} {P} {S} take the column's length, precision and scale ({L=18}: with that default).
// Not generated: gen is false, so this family is listed but cannot be chosen as a physical model's platform; why says so in the wizard's tooltip.
(typeof PLAT !== 'undefined' ? PLAT : require('../platforms.js')).register({
  id: 'json', name: 'JSON Instance', dialect: null, wizardOnly: true, gen: false, why: "Not available: JSON Instance output is not built in this version.",
  maps: {
    'json': ['ARRAY', 'number', 'string({L=18})', 'boolean', 'string({L=18})', 'number', 'string(18)', 'string(18)', 'string(18)', 'string(18)', 'number', 'number', 'number', 'number', 'number', 'number', 'number', 'string(18)', 'string(18)', 'string(18)', 'string(18)', 'integer', 'string(18)', 'number', 'string(18)', 'boolean', 'integer', 'number', 'OBJECT', 'string({L=18})', 'string(18)', 'string(18)', 'number', 'number', 'string({L=18})', 'string(18)', 'number', 'number', 'string({L=18})', 'OBJECT', 'string(18)', 'string(18)', 'string(18)', 'string(18)', 'string(18)', 'string(18)', 'string(18)', 'string(18)', 'string({L=18})', 'string(18)', 'number', 'string(18)', 'number', 'number', 'string(18)', 'string(18)', 'string(18)', 'string', 'string(18)', 'string(18)', 'string(18)', 'string({L=18})', 'string({L=18})', 'string(18)', 'string', 'string(18)'],
  },
  versions: [
    {name:'JSON Instance',map:'json'},
  ],
});
