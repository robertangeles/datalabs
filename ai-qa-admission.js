// Internal only: the trusted bootstrap measures the app and verifies issuer proofs.
const { createPublicKey, randomUUID, verify: verifySignature } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const MAX_AGE = 120_000;
const refuse = () => { throw new Error('QA access refused'); };

function createQaAdmission({ appDigest, verify }) {
  if (typeof appDigest !== 'string' || !/^[a-f0-9]{64}$/.test(appDigest) || typeof verify !== 'function') refuse();
  const challenge = Object.freeze({ appDigest, instance: randomUUID() });
  let admitted = false;
  return Object.freeze({
    challenge,
    async open(provider, proof) {
      if (admitted || !['openai', 'openrouter'].includes(provider) || proof == null) refuse();
      const claims = await Promise.resolve().then(() => verify(proof)).catch(refuse);
      const { subject, expiresAt } = claims ?? {};
      if (!Number.isSafeInteger(expiresAt)) refuse();
      const remaining = expiresAt - Date.now();
      if (admitted || claims?.appDigest !== appDigest || claims?.instance !== challenge.instance ||
          claims?.provider !== provider || typeof subject !== 'string' || !subject ||
          remaining <= 0 || remaining > MAX_AGE) refuse();
      admitted = true;
      const controller = new AbortController();
      const deadline = performance.now() + remaining;
      const timer = setTimeout(() => controller.abort(), remaining);
      timer.unref();
      const revoke = () => { clearTimeout(timer); controller.abort(); };
      return Object.freeze({
        signal: controller.signal,
        revoke,
        assertActive(expectedProvider) {
          if (Date.now() >= expiresAt || performance.now() >= deadline) revoke();
          if (expectedProvider !== provider || controller.signal.aborted) refuse();
        },
      });
    },
  });
}

function createQaProofVerifier(publicKey) {
  let key;
  try {
    if (typeof publicKey === 'string' && publicKey.length <= 256 && publicKey.startsWith('-----BEGIN PUBLIC KEY-----')) key = createPublicKey(publicKey);
  } catch { refuse(); }
  if (key?.asymmetricKeyType !== 'ed25519') refuse();
  return proof => {
    const { payload, signature } = proof ?? {};
    if (typeof payload !== 'string' || payload.length > 256 * 1024 || typeof signature !== 'string' ||
        !/^[\w-]{86}$/.test(signature) || !verifySignature(null, Buffer.from(payload), key, Buffer.from(signature, 'base64url'))) return null;
    try { return JSON.parse(payload); } catch { return null; }
  };
}

module.exports = { createQaAdmission, createQaProofVerifier };
