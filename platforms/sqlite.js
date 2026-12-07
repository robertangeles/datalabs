// @ts-check
// SQLite: older models of this app target it, so it stays a family with one version and no mapping grid (typemap.js SQLITE).
(typeof PLAT !== 'undefined' ? PLAT : require('../platforms.js')).register({ id: 'sqlite', name: 'SQLite', dialect: 'sqlite', ours: true, gen: true, maps: {}, versions: [{ name: 'SQLite', map: 'none', def: true }] });
