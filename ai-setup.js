// Main-process AI consent. Dormant: nothing registers it. The renderer supplies no wording, version or time.
const { PROVIDER_TERMS, isProviderSelectable, isTermsDateCurrent } = require('./ai-providers.js');
const OPTS = require('./options-store.js');

const DISCLOSURE = [
  'By default, the assistant sends your question and model structure in scope, excluding restricted classifications. If you tick “Send table and column descriptions”, it also sends the descriptions you typed in DataLabs, including those of tables with no classification. It does not extract database rows or sample values, saved credentials, governance or security records, or local paths and connection details. Do not paste secrets into a question.',
  'Tables you have not classified are sent. Classify or exclude anything sensitive first.',
  'Requests go directly from this computer to the provider you choose, under your own account agreement and its data handling terms. Archos receives nothing.',
  'You must have the right to share the model with that provider, including when it belongs to a client.',
].join('\n\n');

// read() returns cleaned options; write(next) throws on failure; confirm({ message, detail, button }) is a native main-process dialog.
// off() is ai-sessions off(): stops every send and clears every conversation.
function createAiSetup({ read, write, confirm, off, now = Date.now, table = PROVIDER_TERMS }) {
  const stamp = version => ({ version, ts: new Date(now()).toISOString() });
  const save = next => { try { write(next); return { ok: true }; } catch { return { error: 'Cannot save the options.' }; } };
  let asking = false; // one native dialog at a time; a second request is refused, not queued
  const ask = async dialog => {
    if (asking) return false;
    asking = true;
    try { return await confirm(dialog) === true; } catch { return false; } finally { asking = false; }
  };
  const cancelled = () => ({ error: 'Not confirmed.' });
  const card = provider => isProviderSelectable(provider) && table[provider]?.verified === true
    && isTermsDateCurrent(table[provider].checked, now()) ? table[provider] : null;

  return {
    // No confirmation. off() runs even if the save fails, so nothing keeps sending; the save error is still returned.
    async turnOff() {
      const saved = save({ ...read(), 'ai.on': false });
      const stopped = await off();
      return saved.ok ? stopped : saved;
    },
    async enable() {
      if (read()['ai.on']) return { ok: true };
      if (!await ask({ message: 'Turn on AI Assistant?', detail: DISCLOSURE, button: 'Turn on' })) return cancelled();
      const current = read(), seen = current['ai.disclosure'];
      return save({ ...current, 'ai.on': true, 'ai.disclosure': seen?.version === OPTS.disclosureVersion ? seen : stamp(OPTS.disclosureVersion) });
    },
    async acceptTerms(provider) {
      const shown = card(provider);
      if (!shown || !read()['ai.on']) return { error: 'This provider is not available.' };
      if (read()['ai.terms'][provider]?.version === shown.version) return { ok: true };
      // One link only: a taller native dialog loses its buttons on a small screen. The setup card lists every link.
      if (!await ask({ message: `Accept the data terms for ${provider}?`, detail: `${shown.text}\nChecked ${shown.checked}: ${shown.sourceUrl}`, button: 'Accept' })) return cancelled();
      const current = read();
      if (!current['ai.on'] || card(provider)?.version !== shown.version) return { error: 'The assistant or the terms changed. Try again.' };
      return save({ ...current, 'ai.terms': { ...current['ai.terms'], [provider]: stamp(shown.version) } });
    },
  };
}

module.exports = { createAiSetup, DISCLOSURE };
