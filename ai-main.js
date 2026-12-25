// Main-process wiring for AI Assistant: consent, API keys, Turn off and Clear log. main.js loads it only for an
// unpackaged preview launch, so users have no ai:* handler. No preview or send handler yet.
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { createAiSetup } = require('./ai-setup.js');
const { createAiCredentials } = require('./ai-credentials.js');
const { createAiAdmission } = require('./ai-admission.js');
const { createAiSessions } = require('./ai-sessions.js');
const { createAudit } = require('./ai-audit.js');

// The audit's document-path salt: made once per user. A damaged file leaves the audit failing closed.
function salt(userData) {
  const file = path.join(userData, 'ai-audit.salt');
  try { fs.writeFileSync(file, randomBytes(32), { flag: 'wx', mode: 0o600 }); } catch { /* already there */ }
  try { return fs.readFileSync(file); } catch { return undefined; }
}

function createAiHandlers({ app, dialog, window, safeStorage, userData, read, write, getSecret, setSecret, revokeSecret }) {
  // A Turn off that could not be saved still counts as off until a later save works.
  let latched = false;
  const current = () => latched ? { ...read(), 'ai.on': false } : read();
  const save = next => { write(next); latched = false; };
  const keyring = async () => await safeStorage.isAsyncEncryptionAvailable() && safeStorage.getSelectedStorageBackend?.() !== 'basic_text';

  const audit = createAudit({ userData, salt: salt(userData) });
  const credentials = createAiCredentials({ read: current, keyring, getSecret, setSecret, revokeSecret });
  const version = app.getVersion();
  const sessions = createAiSessions({ admission: createAiAdmission({ binding: credentials.binding, audit, app: version }), audit, app: version });
  const confirm = async ({ message, detail, button }) => (await dialog.showMessageBox(window(), {
    type: 'question', buttons: ['Cancel', button], defaultId: 0, cancelId: 0, noLink: true, message, detail,
  })).response === 1;
  const setup = createAiSetup({ read: current, write: save, confirm, off: sessions.off });

  return {
    ...credentials.handlers,
    'ai:enable': () => setup.enable(),
    'ai:acceptTerms': provider => setup.acceptTerms(provider),
    'ai:turnOff': async () => {
      const reply = await setup.turnOff();
      if (reply.error) latched = true;
      return reply;
    },
    'ai:clearLog': () => audit.confirmClear(dialog, window()),
  };
}

module.exports = { createAiHandlers };
