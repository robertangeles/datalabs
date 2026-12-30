// Main-process API key guard. Dormant: nothing registers it. The keyring is touched only after the protected opt-in.
const { TARGETS, PROVIDER_TERMS, isProviderSelectable, isTermsDateCurrent, profileBlocked } = require('./ai-providers.js');
const OPTS = require('./options-store.js');

const NO_KEYRING = 'API key not saved: no OS keyring available';
const keyOK = key => typeof key === 'string' && key.length >= 8 && key.length <= 512 && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(key);

// A renderer argument is exactly these own data properties, naming a cloud provider.
const argOK = (v, fields) => !!v && Object.getPrototypeOf(v) === Object.prototype && Reflect.ownKeys(v).length === fields.length
  && fields.every(k => Object.hasOwn(Object.getOwnPropertyDescriptor(v, k) || {}, 'value'))
  && typeof v.provider === 'string' && Object.hasOwn(TARGETS, v.provider) && v.provider !== 'local' && !profileBlocked(v.provider);

// read() returns cleaned main-owned options. keyring() is true only for a real OS keyring (never basic_text).
// localServer() returns main's own { host, port, listenerPorts } for the Local provider, never values from a request.
function createAiCredentials({ read, keyring, getSecret, setSecret, revokeSecret, localServer, brokered = false, cloudAvailable = () => true, now = Date.now, table = PROVIDER_TERMS }) {
  const on = () => read()['ai.on'] === true;
  const consented = provider => {
    const o = read();
    return o['ai.on'] === true && isProviderSelectable(provider) && isTermsDateCurrent(table[provider]?.checked, now())
      && o['ai.disclosure']?.version === OPTS.disclosureVersion && o['ai.terms']?.[provider]?.version === table[provider].version;
  };
  const slot = provider => `ai:${provider}`; // the only slot ever read for a provider: no fallback

  const handler = (fields, run) => async (...args) => {
    try {
      if (!on()) return { error: 'off' };
      if (args.length !== 1 || !argOK(args[0], fields) || !Object.hasOwn(table, args[0].provider)) return { error: 'Invalid AI request' };
      return await run(args[0]);
    } catch { return { error: 'AI key operation failed' }; }
  };

  return {
    // Installed Options receives only presence; a broker fingerprint has no key suffix to display.
    handlers: {
      'ai:status': handler(['provider'], async ({ provider }) => {
        if (!cloudAvailable()) return { configured: false, cloudUnavailable: true };
        if (!await keyring()) return { configured: false, unavailable: true };
        if (!on()) return { error: 'off' };
        const key = await getSecret(slot(provider));
        if (!on()) return { error: 'off' };
        const configured = keyOK(key);
        return configured && !brokered && provider !== 'openrouter' ? { configured, lastFour: key.slice(-4) } : { configured };
      }),
      'ai:setKey': handler(['provider', 'key'], async ({ provider, key }) => {
        if (!isProviderSelectable(provider)) return { error: 'This provider is not available.' };
        if (!keyOK(key)) return { error: 'Invalid AI request' };
        if (!cloudAvailable()) return { error: 'Key not saved: Cloud is unavailable. Choose Local.' };
        if (!await keyring()) return { error: NO_KEYRING };
        if (!on()) return { error: 'off' };
        return (await setSecret(slot(provider), key))?.ok === true ? { ok: true } : { error: 'The key was not saved. Check your OS keyring and try again.' };
      }),
      'ai:revokeKey': handler(['provider'], async ({ provider }) =>
        (await revokeSecret(slot(provider)))?.ok === true ? { ok: true } : { error: 'AI key operation failed' }),
    },
    // Main only: true when a send would fail because no usable key is saved.
    async noKey(provider) {
      try { return provider !== 'local' && consented(provider) && !(await keyring() && keyOK(await getSecret(slot(provider)))); } catch { return false; }
    },
    // Main only, never an IPC reply: the key or opaque broker binding for this host, or null.
    // Local has no key: the same consent gives its server settings, and the keyring is never touched.
    async binding(provider) {
      try {
        if (provider === 'local') {
          if (!consented(provider)) return null;
          const { host, port, listenerPorts } = localServer();
          return { provider, host, port, listenerPorts };
        }
        if (!consented(provider) || !cloudAvailable() || !await keyring() || !consented(provider)) return null;
        const value = await getSecret(slot(provider));
        return keyOK(value) && consented(provider) ? { provider, host: TARGETS[provider].host, value } : null;
      } catch { return null; }
    },
  };
}

module.exports = { createAiCredentials };
