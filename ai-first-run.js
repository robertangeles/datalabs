// First-run setup for the preview. Main owns consent, connections and storage.
const AI_HOSTED = { anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google', xai: 'xAI', openrouter: 'OpenRouter' };
const AI_UNSAVED = 'AI Assistant is off until you close DataLabs, but that could not be saved. Choose Turn off to try again.';
const AI_RESTARTED = 'Conversation restarted: what may be sent changed. Earlier turns will no longer be sent.';

function createAiFirstRun(root, { ai, cards, previous = '', using = '', localModel = '', on = false, unsaved = false, done = () => {} }) {
  const node = (tag, text = '', props = {}) => Object.assign(root.ownerDocument.createElement(tag), { textContent: text }, props);
  const status = node('p'), notice = node('p'), body = node('div');
  for (const el of [status, notice]) el.setAttribute('role', 'status');
  const button = (text, onclick) => node('button', text, { type: 'button', onclick });
  const group = (title, ...items) => { const box = node('fieldset', '', { className: 'ai-setup-group' }); box.append(node('legend', title), ...items); return box; };
  const pickProvider = id => {
    const pick = node('select', '', { ariaLabel: 'Provider' });
    const eligible = Object.keys(AI_HOSTED).filter(value => cards[value]?.verified === true);
    pick.append(...eligible.map(value => node('option', AI_HOSTED[value], { value })));
    pick.value = eligible.includes(id) ? id : eligible[0] || '';
    return pick;
  };
  const enter = act => e => { if (e.key === 'Enter') { e.preventDefault(); act(); } };
  const call = async run => { try { return await run() || {}; } catch { return {}; } };
  const say = async (run, ok, bad) => {
    const view = body.firstChild;
    status.textContent = '';
    const reply = await call(run);
    if (view === body.firstChild) status.textContent = reply.ok === true ? reply.cancelled ? 'The log was not cleared.' : ok : reply.error || bad;
    return reply.ok === true;
  };
  const clear = () => button('Clear log', () => say(() => ai.clearLog(), 'Log cleared.', 'The log could not be cleared.'));
  const turn = () => button('Turn off', turnOff);

  function start(message = '') {
    status.textContent = message;
    const cards = node('div', '', { className: 'ai-setup-choices' });
    cards.append(group('On this computer', node('p', 'Use a local model server without an API key.'), button('Local', () => review('local'))),
      group('Over the internet', node('p', 'Choose a Cloud provider. An API key is required.'),
        button('Cloud', () => review(AI_HOSTED[using] ? using : 'anthropic'))));
    body.replaceChildren(node('p', 'Choose where the assistant runs. Nothing changes until you confirm.'), cards,
      ...(on || unsaved ? [turn()] : []), clear());
  }

  async function turnOff() {
    const controls = [...body.children];
    for (const c of controls) c.disabled = true;
    let reply;
    try { reply = await ai.turnOff(); } catch {}
    if (reply?.ok !== true) {
      for (const c of controls) c.disabled = false;
      status.textContent = reply?.error ? AI_UNSAVED : 'AI Assistant could not be turned off. Try again.';
      return;
    }
    on = unsaved = false;
    start(['AI Assistant is off.', reply.warning].filter(Boolean).join(' '));
  }

  function localSettings() {
    let savedPort = 0, revision = 0;
    const port = node('input', '', { inputMode: 'numeric', ariaLabel: 'Local port', placeholder: 'Local port' });
    const model = node('input', '', { ariaLabel: 'Local model name', placeholder: 'Type a model name', value: localModel });
    const pick = node('select', '', { ariaLabel: 'Discovered local models', disabled: true });
    const connection = node('p', 'Connection not checked.');
    connection.setAttribute('role', 'status');
    const reset = () => { revision++; pick.disabled = true; pick.replaceChildren(node('option', 'No models loaded', { value: '' })); connection.textContent = 'Connection not checked.'; };
    reset();
    port.oninput = reset;
    const savePort = async () => {
      const value = /^\d{1,5}$/.test(port.value) ? Number(port.value) : -1;
      if (await say(() => ai.port(value), 'Local port saved.', 'The port was not saved.')) {
        if (savedPort !== value) { reset(); model.value = localModel = ''; }
        savedPort = value;
      }
    };
    port.onkeydown = enter(savePort);
    void call(() => ai.port()).then(r => { savedPort = r.port || 0; if (!port.value && savedPort) port.value = String(savedPort); });
    const check = button('Find models', async () => {
      if (!savedPort || Number(port.value) !== savedPort) { connection.textContent = 'Save the local port before checking.'; return; }
      reset(); const mine = revision;
      check.disabled = true; connection.textContent = 'Checking the configured local server…';
      const reply = await call(() => ai.localModels());
      check.disabled = false;
      if (mine !== revision) return;
      const models = reply.models || [];
      pick.replaceChildren(node('option', 'Choose a discovered model…', { value: '' }), ...models.map(value => node('option', value, { value })));
      pick.disabled = !models.length;
      connection.textContent = reply.error || (!reply.models ? 'Connection check failed.' : models.length ? 'Connected. Choose a model or enter its name.' : 'Connected, but no usable models were listed. Enter the name manually.');
    });
    pick.onchange = () => { if (pick.value) model.value = pick.value; };
    const saveModel = async () => {
      if (!savedPort || Number(port.value) !== savedPort) { status.textContent = 'Save the local port first.'; return; }
      const value = model.value.trim();
      if (await say(() => ai.localModel(value), 'Local model saved.', 'The model was not saved.')) localModel = value;
    };
    model.onkeydown = enter(saveModel);
    return group('Local · 127.0.0.1', port, button('Save port', savePort), check, connection, pick, model, button('Save model', saveModel));
  }

  function cloudSettings(id) {
    const key = node('input', '', { type: 'password', ariaLabel: 'API key', placeholder: 'API key', autocomplete: 'off' });
    const storage = node('p', 'Checking whether API keys can be saved…');
    storage.setAttribute('role', 'status');
    const refresh = async () => {
      const r = await call(() => ai.status(id));
      const message = r.cloudUnavailable ? 'Cloud is unavailable: this session has no external network interface. Choose Local, or open DataLabs in a network-enabled session.'
        : r.unavailable ? 'Secure storage is unavailable. Unlock your OS keyring or open DataLabs in a session with secure storage. You can also choose Local.'
          : r.configured === true ? 'API key saved.' : r.configured === false ? 'No saved API key.' : 'Could not check secure storage. Reopen Options to try again, or choose Local.';
      storage.textContent = `${message} Connection not tested.`;
      key.disabled = saveButton.disabled = typeof r.configured !== 'boolean' || !!(r.unavailable || r.cloudUnavailable || r.error);
      remove.disabled = false;
    };
    const lock = () => { key.disabled = saveButton.disabled = remove.disabled = true; };
    const save = async () => {
      if (saveButton.disabled) return;
      const value = key.value; key.value = ''; lock();
      await say(() => ai.setKey(id, value), 'Key saved.', 'The key was not saved. Reopen Options and try again.');
      await refresh();
    };
    const saveButton = button('Save key', save);
    const remove = button('Remove key', async () => {
      if (remove.disabled) return;
      lock(); await say(() => ai.revokeKey(id), 'Key removed.', 'The key was not removed.'); await refresh();
    });
    lock();
    key.onkeydown = enter(save);
    void refresh();
    return group(`Cloud · ${AI_HOSTED[id]}`, storage, key, saveButton, remove);
  }

  function review(first) {
    const local = first === 'local', card = node('p'), source = node('p'), pick = pickProvider(first);
    const next = button('Continue', () => confirm(local ? first : pick.value, [next, cancel, pick])), cancel = button('Cancel', () => start('Cancelled. Nothing was changed.'));
    const show = () => {
      const c = cards[local ? first : pick.value];
      card.textContent = c ? c.text : 'The data terms for this provider are not available.';
      source.textContent = c ? [c.sourceUrl, c.retentionSourceUrl, c.logsSourceUrl, `Checked ${c.checked}`].filter(Boolean).join('\n') : '';
      next.disabled = c?.verified !== true; status.textContent = '';
    };
    card.style.whiteSpace = source.style.whiteSpace = 'pre-line';
    pick.onchange = show;
    body.replaceChildren(group(local ? 'Local data terms' : 'Cloud data terms', ...(local ? [] : [pick]), card, source, next, cancel));
    show();
  }

  async function confirm(id, controls) {
    const name = AI_HOSTED[id] || 'the local model';
    for (const c of controls) c.disabled = true;
    notice.textContent = '';
    if ((await call(() => ai.enable())).ok !== true) return start('AI Assistant was not turned on.');
    on = true;
    if ((await call(() => ai.acceptTerms(id))).ok !== true) return start(`AI Assistant is on, but the data terms for ${name} were not accepted.`);
    using = id;
    body.replaceChildren(id === 'local' ? localSettings() : cloudSettings(id), button('Back', () => start()), turn(), clear());
    status.textContent = `Data terms accepted for ${name}. No connection was made.`;
    if (previous && previous !== id) notice.textContent = AI_RESTARTED;
    done(id);
  }

  root.replaceChildren(status, notice, body);
  start(unsaved ? AI_UNSAVED : '');
}

if (typeof module !== 'undefined') module.exports = { createAiFirstRun, AI_RESTARTED };
