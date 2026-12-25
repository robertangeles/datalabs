// First-run setup for AI Assistant. Dormant: no page loads it. It only asks main; ai-setup.js owns the consent wording, checks and storage.
// ai: the preload's api.ai. cards: PROVIDER_TERMS rows, for display only. previous: the provider of the open conversation, if it has turns.
// using: the provider in use, so the key window opens on it.
const AI_HOSTED = { anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google', xai: 'xAI' };
const AI_UNSAVED = 'AI Assistant is off until you close DataLabs, but that could not be saved. Choose Turn off to try again.';
const AI_RESTARTED = 'Conversation restarted: what may be sent changed. Earlier turns will no longer be sent.';

function createAiFirstRun(root, { ai, cards, previous = '', using = '', on = false, unsaved = false, done = () => {} }) {
  const node = (tag, text = '', props = {}) => Object.assign(root.ownerDocument.createElement(tag), { textContent: text }, props);
  const status = node('p'), notice = node('p'), body = node('div');
  for (const el of [status, notice]) el.setAttribute('role', 'status');
  const button = (text, onclick) => node('button', text, { type: 'button', onclick });

  // on: the saved ai.on, then main's replies. While true there is something to turn off.

  function start(message = '') {
    status.textContent = message;
    body.replaceChildren(node('p', 'Choose where the assistant runs. Nothing changes until you confirm.'),
      button('Local', () => review('local')), button('Hosted', () => review('anthropic')));
    if (on || unsaved) body.append(button('Turn off', turnOff));
    body.append(...setupExtras());
  }

  // Key, Local port and Clear log. A typed key leaves the field before main is asked, and no reply shows it.
  function setupExtras(provider) {
    const said = node('p'), box = node('div'), out = [said, box, button('Clear log', () => run(() => ai.clearLog(), 'Log cleared.', 'The log could not be cleared.'))];
    said.setAttribute('role', 'status');
    async function run(call, ok, bad) {
      said.textContent = '';
      let reply;
      try { reply = await call(); } catch {}
      said.textContent = reply?.ok !== true ? reply?.error || bad : reply.cancelled ? 'The log was not cleared.' : ok;
    }
    if (!on) return out;
    const enter = act => e => { if (e.key === 'Enter') { e.preventDefault(); act(); } };
    const pick = node('select', '', { ariaLabel: 'Key provider' });
    pick.append(...Object.entries(AI_HOSTED).map(([value, name]) => node('option', name, { value })));
    pick.value = [provider, using].find(id => AI_HOSTED[id]) || 'anthropic';
    const key = node('input', '', { type: 'password', ariaLabel: 'API key', placeholder: 'API key', autocomplete: 'off' });
    const save = () => { const value = key.value; key.value = ''; return run(() => ai.setKey(pick.value, value), 'Key saved.', 'The key was not saved.'); };
    const port = node('input', '', { inputMode: 'numeric', ariaLabel: 'Local port', placeholder: 'Local port' });
    const savePort = () => run(() => ai.port(/^\d{1,5}$/.test(port.value) ? Number(port.value) : -1), 'Local port saved.', 'The port was not saved.');
    key.onkeydown = enter(save);
    port.onkeydown = enter(savePort);
    Promise.resolve(ai.port?.()).then(r => { if (r?.port && !port.value) port.value = String(r.port); }, () => {});
    box.append(pick, key, button('Save key', save), button('Remove key', () => run(() => ai.revokeKey(pick.value), 'Key removed.', 'The key was not removed.')),
      node('br'), port, button('Save port', savePort));
    return out;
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

  function review(first) {
    let id = first;
    const local = first === 'local', card = node('p'), source = node('p');
    const pick = node('select', '', { ariaLabel: 'Provider' });
    const next = button('Continue', () => confirm(id, [next, cancel, pick])), cancel = button('Cancel', () => start('Cancelled. Nothing was changed.'));
    const show = () => {
      const c = cards[id];
      card.textContent = c ? c.text : 'The data terms for this provider are not available.';
      source.textContent = c ? [c.sourceUrl, c.retentionSourceUrl, c.logsSourceUrl, `Checked ${c.checked}`].filter(Boolean).join('\n') : '';
      next.disabled = !c; status.textContent = '';
    };
    card.style.whiteSpace = source.style.whiteSpace = 'pre-line';
    pick.append(...Object.entries(AI_HOSTED).map(([value, name]) => node('option', name, { value })));
    pick.value = id; pick.onchange = () => { id = pick.value; show(); };
    body.replaceChildren(node('p', local ? 'Use a model server on this computer. No API key is needed.' : 'Use a provider over the internet. You will need an API key; this step does not ask for it.'),
      ...(local ? [] : [pick]), card, source, next, cancel);
    show();
  }

  async function confirm(id, controls) {
    const name = AI_HOSTED[id] || 'the local model', ask = async call => { try { return (await call())?.ok === true; } catch { return false; } };
    for (const c of controls) c.disabled = true;
    notice.textContent = '';
    if (!await ask(() => ai.enable())) return start('AI Assistant was not turned on.');
    on = true;
    // Main accepts terms only once the assistant is on, so say plainly what state a refusal here leaves.
    if (!await ask(() => ai.acceptTerms(id))) return start(`AI Assistant is on, but the data terms for ${name} were not accepted.`);
    body.replaceChildren(button('Turn off', turnOff), ...setupExtras(id));
    status.textContent = `Data terms accepted for ${name}. No connection was made.`;
    if (previous && previous !== id) notice.textContent = AI_RESTARTED;
    done(id);
  }

  root.replaceChildren(status, notice, body);
  start(unsaved ? AI_UNSAVED : '');
}

if (typeof module !== 'undefined') module.exports = { createAiFirstRun, AI_RESTARTED };
