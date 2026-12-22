// A fake provider key, new every call: never a real key. Tests grep logs, files and requests for it.
const crypto = require('crypto');
const fakeKey = () => 'sk-ZZFAKE-' + crypto.randomBytes(12).toString('hex');
module.exports = { fakeKey };
