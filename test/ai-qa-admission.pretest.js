const { test } = require('node:test');
const assert = require('node:assert/strict');

const digest = 'a'.repeat(64);
const other = 'b'.repeat(64);
const setup = () => {
  const create = require('../ai-qa-admission').createQaAdmission;
  // Only this in-process issuer can verify a proof; client-supplied claims are not proofs.
  const issued = new WeakMap();
  const verify = proof => issued.get(proof);
  const admission = create({ appDigest: digest, verify });
  const issue = (claims = {}) => {
    const proof = {};
    issued.set(proof, { ...admission.challenge, provider: 'openai', subject: 'synthetic-qa',
      expiresAt: Date.now() + 1000, ...claims });
    return proof;
  };
  return { admission, issue, create, verify };
};

test('only the verified exact app instance and provider open a QA session', async () => {
  const { admission, issue, create, verify } = setup();
  for (const proof of [undefined, { ...admission.challenge, subject: 'self-asserted' },
    issue({ appDigest: other }), issue({ provider: 'openrouter' }), issue({ subject: '' }),
    issue({ expiresAt: Date.now() - 1 }), issue({ expiresAt: Date.now() + 121_000 })]) {
    await assert.rejects(admission.open('openai', proof), /QA access refused/);
  }
  const proof = issue();
  await assert.rejects(create({ appDigest: digest, verify }).open('openai', proof), /QA access refused/);
  const [winner, duplicate] = await Promise.allSettled([admission.open('openai', proof), admission.open('openai', proof)]);
  assert.equal(winner.status, 'fulfilled');
  assert.equal(duplicate.status, 'rejected');
  const { assertActive, revoke, signal } = winner.value;
  assert.doesNotThrow(() => assertActive('openai'));
  assert.throws(() => assertActive('openrouter'), /QA access refused/);
  revoke();
  assert.equal(signal.aborted, true);
  assert.throws(() => assertActive('openai'), /QA access refused/);
  await assert.rejects(admission.open('openai', proof), /QA access refused/);
});

test('an admitted session aborts at expiry without another request', async () => {
  const { admission, issue } = setup();
  const session = await admission.open('openai', issue({ expiresAt: Date.now() + 30 }));
  const expired = require('node:events').once(session.signal, 'abort');
  await Promise.all([expired, require('node:timers/promises').setTimeout(50)]);
  assert.throws(() => session.assertActive('openai'), /QA access refused/);
});
