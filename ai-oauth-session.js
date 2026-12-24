// Main-only, synthetic OAuth lifecycle. No app/IPC entry point (DR-25).
const fs = require('node:fs');
const KEY = 'ai:openai:oauth';
const CLIENT = 'offline-public-client';
const IN = Object.freeze({ signedIn: true }), OUT = Object.freeze({ signedIn: false });
const AGAIN = Object.freeze({ ...OUT, error: 'Sign in again' }), DELETE_FAILED = Object.freeze({ ...OUT, error: 'Could not delete sign-in credentials.' });
const token = v => typeof v === 'string' && v.length > 0 && v.length <= 16384;
const valid = p => p && token(p.accessToken) && token(p.refreshToken) && Number.isSafeInteger(p.expiresAt) && p.expiresAt > 0;

function createOfflineSession({ store, safeStorage, post, now = Date.now, platform = process.platform }) {
  const marker = `${store.file}.oauth-signed-out`;
  const saved = () => fs.lstatSync(marker, { throwIfNoEntry: false }) ? undefined : store.get(KEY);
  const markSignedOut = () => {
    try { fs.writeFileSync(marker, '', { flag: 'a', mode: 0o600 }); } catch { /* Still attempt deletion. */ }
  };
  let active, signingOut, locked = false, epoch = 0;
  const supported = backend => !!backend && backend !== 'basic_text' && backend !== 'unknown';
  const secure = async () => (await safeStorage.isAsyncEncryptionAvailable()) && (platform !== 'linux' || supported(safeStorage.getSelectedStorageBackend()));
  // On Linux, require v11 both ways: Electron can report a keyring yet return v10.
  const protectedBytes = bytes => platform !== 'linux' || bytes.subarray(0, 3).toString() === 'v11';
  const read = async ciphertext => {
    if (!ciphertext || !(await secure())) return;
    const bytes = Buffer.from(ciphertext, 'base64');
    if (!protectedBytes(bytes)) return;
    const pair = JSON.parse((await safeStorage.decryptStringAsync(bytes)).result);
    return valid(pair) ? pair : undefined;
  };
  async function status() {
    if (locked || active || signingOut) return OUT;
    const at = epoch;
    try {
      const pair = await read(saved());
      return at === epoch && pair?.expiresAt > now() ? IN : OUT;
    } catch { return OUT; }
  }
  async function update(fields, isRefresh) {
    if (active || signingOut || (isRefresh && locked)) return OUT;
    const operation = active = new AbortController(); ++epoch;
    try {
      if (!(await secure())) throw new Error();
      if (active !== operation) return OUT;
      const form = await fields(operation.signal);
      if (active !== operation) return OUT;
      const reply = await post('token', { client_id: CLIENT, ...form }, operation.signal);
      if (active !== operation) return OUT;
      const pair = { accessToken: reply.access_token, refreshToken: reply.refresh_token, expiresAt: now() + reply.expires_in * 1000 };
      if (!(Number.isSafeInteger(reply.expires_in) && reply.expires_in > 0 && valid(pair))) throw new Error();
      const bytes = await safeStorage.encryptStringAsync(JSON.stringify(pair));
      if (!protectedBytes(bytes)) throw new Error();
      if (active !== operation) return OUT;
      // Once queued, signOut's removal follows this write in the same queue.
      await store.put(KEY, () => bytes.toString('base64'));
      if (active !== operation) return OUT;
      if (!isRefresh) fs.rmSync(marker, { force: true });
      locked = false;
      return IN;
    } catch {
      if (active !== operation) return OUT;
      locked = true;
      markSignedOut();
      try { await store.remove(KEY); } catch { return DELETE_FAILED; }
      return AGAIN;
    } finally { if (active === operation) active = undefined; }
  }
  const signIn = authorize => update(async signal => {
    const { code, verifier, redirectUri } = await authorize(signal);
    return { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri };
  }, false);
  const refresh = () => update(async () => {
    const pair = await read(saved());
    if (!pair) throw new Error();
    return { grant_type: 'refresh_token', refresh_token: pair.refreshToken };
  }, true);
  function signOut() {
    if (signingOut) return signingOut;
    locked = true; ++epoch;
    active?.abort(); active = undefined;
    signingOut = (async () => {
      let previous, result = OUT;
      markSignedOut();
      try { previous = await store.remove(KEY); }
      catch { result = DELETE_FAILED; try { previous = store.get(KEY); } catch {} }
      try {
        const pair = await read(previous);
        if (pair) await post('revoke', { client_id: CLIENT, token: pair.refreshToken, token_type_hint: 'refresh_token' });
      } catch { /* Local removal does not depend on the provider. */ }
      return result;
    })().finally(() => { signingOut = undefined; });
    return signingOut;
  }
  return { signIn, refresh, signOut, status };
}
module.exports = { createOfflineSession };
