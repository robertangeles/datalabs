// Electron safeStorage stub, switchable per test: ok | unavailable | basic_text (Linux without a keyring: "available" but not secret).
// ok-mode ciphertext is XOR with a per-instance random pad, so a stored value never contains the plain key (assert on s.lastCipher).
const crypto = require('crypto');
function createSafeStorage(mode = 'ok') {
  const pad = crypto.randomBytes(64), calls = { encrypt: 0, decrypt: 0 }; let lastCipher = null;
  const x = b => Buffer.from(b.map((v, i) => v ^ pad[i % pad.length]));
  const s = {
    mode, calls, get lastCipher() { return lastCipher; },
    setMode(m) { if (!['ok', 'unavailable', 'basic_text'].includes(m)) throw new Error('unknown safeStorage mode ' + m); s.mode = m; },
    isEncryptionAvailable: () => s.mode !== 'unavailable',
    getSelectedStorageBackend: () => s.mode === 'basic_text' ? 'basic_text' : s.mode === 'ok' ? 'gnome_libsecret' : 'unknown',
    encryptString(t) { calls.encrypt++; if (s.mode === 'unavailable') throw new Error('Error while encrypting the text provided to safeStorage.encryptString. Encryption is not available.');
      return (lastCipher = s.mode === 'basic_text' ? Buffer.from('v10' + t) : Buffer.concat([Buffer.from('v11'), x(Buffer.from(t))])); },
    decryptString(b) { calls.decrypt++; if (s.mode === 'unavailable') throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString. Decryption is not supported.');
      return String(b.subarray(0, 3)) === 'v10' ? String(b.subarray(3)) : String(x(b.subarray(3))); },
  };
  return s;
}
module.exports = { createSafeStorage };
