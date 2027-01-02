// Main-process wiring for AI Assistant: consent, API keys, preview, send, claim, cancel, Turn off and Clear log. main.js loads it only for an
// unpackaged preview launch, so users have no ai:* handler.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomBytes, randomUUID } = require('node:crypto');
const { redactQuestion } = require('./ai-redact.js');
const { createAiSetup } = require('./ai-setup.js');
const { createAiCredentials } = require('./ai-credentials.js');
const { createAiAdmission } = require('./ai-admission.js');
const { createAiSessions } = require('./ai-sessions.js');
const { createAudit } = require('./ai-audit.js');
const { createAiMcp } = require('./ai-mcp.js');
const transport = require('./ai-transport.js'), { localModels, testLocalModel } = transport;
const { PROVIDER_TERMS, OPENROUTER_ROUTING_NOTICE, TARGETS, selectableModel, singleInstall, profileBlocked, pageCards, pageOptions } = require('./ai-providers.js');
// Preview Live's pinned relay and Ollama's default API. Never enumerate ports.
const LOCAL_DISCOVERY_PORTS = [8888, 11434];

// Adds the setup dialog and Help articles to the first window (the app's own).
const loadPage = app => app.once('browser-window-created', (_event, win) => win.webContents.on('did-finish-load', () => win.webContents.executeJavaScript(`
  window.AI_CARDS = ${JSON.stringify(pageCards(PROVIDER_TERMS))};
  for (const src of ['ai-first-run.js', 'ai-help.js', 'ai-ui.js', 'ai-guide.js', 'ai-review-dialog.js', 'ai-chat.js', 'model-review.js']) document.body.append(Object.assign(document.createElement('script'), { src, async: false }));
`)));

// The audit's document-path salt: made once per user. A damaged file leaves the audit failing closed.
function salt(userData) {
  const file = path.join(userData, 'ai-audit.salt');
  try { fs.writeFileSync(file, randomBytes(32), { flag: 'wx', mode: 0o600 }); } catch { /* already there */ }
  try { return fs.readFileSync(file); } catch { return undefined; }
}

// openDocs is main's own map of the window's open documents: docId -> { path, dir }.
function createAiHandlers({ app, dialog, window, safeStorage, userData, read, write, getSecret, setSecret, revokeSecret, openDocs }) {
  loadPage(app);
  const openAi = require('./build/openai-composer').takeStartup();
  // Single-install profile: keys and hosted sends use the host broker's fixed socket, not the in-app keyring or network.
  const profile = singleInstall(), keys = profile && transport.profileKeys(), ordinary = profile ? transport.profileSend() : transport.send;
  const send = openAi ? (provider, request, binding, signal, local) => {
    if (provider === openAi.provider) return openAi.send(provider, request, binding, signal);
    if (provider === 'local') return ordinary(provider, request, binding, signal, local);
    return Promise.resolve({ error: { class: 'refused', msg: 'Provider unavailable in this preview.' } });
  } : ordinary;
  if (profile) ({ getSecret, setSecret, revokeSecret } = keys);
  if (openAi) {
    getSecret = slot => slot === `ai:${openAi.provider}` ? openAi.binding() : Promise.resolve(null);
    setSecret = revokeSecret = async () => ({ error: 'Read-only preview' });
    if (openAi.close) app.once('will-quit', () => { void openAi.close(); });
  }
  // A Turn off that could not be saved still counts as off until a later save works.
  let latched = false, finding, discovered;
  const cancelLocal = () => { finding?.abort(); discovered = undefined; };
  const current = () => latched ? { ...read(), 'ai.on': false } : read();
  const save = next => { write(next); latched = false; };
  const keyring = openAi ? async () => true : profile ? keys.keyring : async () => await safeStorage.isAsyncEncryptionAvailable() && safeStorage.getSelectedStorageBackend?.() !== 'basic_text';

  // Model Personality: main alone reads and writes it. Text that fails the checks is never returned, logged or sent.
  const PERSONALITY_MAX = 2000, personalityFile = path.join(userData, 'ai-personality.json');
  const validText = text => typeof text === 'string' && text.length <= PERSONALITY_MAX && text.isWellFormed() && !/[\x00-\x08\x0b-\x1f\x7f-\x9f]/u.test(text);
  let savedPersonality;
  try {
    const text = JSON.parse(fs.readFileSync(personalityFile, 'utf8'));
    if (validText(text) && redactQuestion(text) === text) savedPersonality = text;
  } catch (e) { if (e.code === 'ENOENT') savedPersonality = ''; }

  const audit = createAudit({ userData, salt: salt(userData) });
  audit.prune(); // Retention (90 days, 10 MB). Never throws; an unusable log already refuses every send.
  // No AI listener runs in this app yet, so there is no own port to refuse.
  const localServer = () => ({ host: '127.0.0.1', port: current()['ai.localPort'], listenerPorts: [] });
  // A loopback-only launch cannot reach Cloud. An interface is not a connection test.
  const cloudAvailable = openAi ? () => true : profile ? transport.profileAvailable : () => Object.values(os.networkInterfaces()).flat().some(address => !address.internal);
  const table = pageCards(PROVIDER_TERMS);
  const credentials = createAiCredentials({ table, read: current, cloudAvailable, keyring, getSecret, setSecret, revokeSecret, localServer, brokered: profile || !!openAi });
  const fetchCatalog = openAi ? async () => { const model = await openAi.model; return { models: model ? [{ id: model, name: model }] : [] }; }
    : profile ? transport.profileCatalog() : transport.hostedModels;
  let catalog;
  const clearCatalog = () => { catalog?.controller.abort(); catalog = undefined; };
  const keyChange = handler => async request => {
    const reply = await handler(request);
    if (reply.ok) {
      if (catalog?.provider === request.provider) clearCatalog();
      window()?.webContents.send('ai:keyChanged', request.provider);
    }
    return reply;
  };
  const version = app.getVersion();
  const confirm = async ({ message, detail, button, signal }) => (await dialog.showMessageBox(window(), {
    type: 'question', buttons: ['Cancel', button], defaultId: 0, cancelId: 0, noLink: true, message, detail, signal,
  })).response === 1;
  // Main supplies the destination, counts and the checked table name, not the request's labels.
  const confirmSend = ({ provider, model, proposing, localEndpoint, bytes, objects, modelOmitted, descriptions, turns, exception, personality }) => {
    const local = provider === 'local';
    const extra = exception ? `\n\nInclude the excluded table “${exception}” for this request only (structure only).` : '';
    const routing = provider === 'openrouter' ? `\n\n${OPENROUTER_ROUTING_NOTICE}` : '';
    const lines = ['your question', 'DataLabs’ instructions to the model',
      modelOmitted ? 'nothing from your model: it is empty' : 'project details, such as the model name and database type',
      objects && `names and structure of ${objects} model ${objects === 1 ? 'object' : 'objects'}`,
      turns && `${turns * 2} earlier messages`,
      descriptions && `${descriptions} ${descriptions === 1 ? 'description' : 'descriptions'}`, personality && 'your Model Personality'];
    return confirm({
      message: `Send this request to ${local ? localEndpoint : TARGETS[provider].host}?${local ? '' : `\nModel: ${model}. ${proposing ? 'You review changes before anything is applied.' : 'Your model will not change.'}`}`,
      detail: (local ? `${bytes} bytes go to the local server on this computer: your question, names and structure of ${objects} model objects, ${descriptions ? `${descriptions} ${descriptions === 1 ? 'description' : 'descriptions'}, ` : ''}${personality ? `your Model Personality (${personality} characters), ` : ''}and ${turns} earlier turns.`
        : `This leaves your computer:\n• ${lines.filter(Boolean).join('\n• ')}`) + extra + routing, button: 'Send',
    });
  };
  const onSent = id => { const win = window(); if (win && !win.isDestroyed()) win.webContents.send('ai:sent', id); };
  const sessions = createAiSessions({ confirmSend, noKey: credentials.noKey, admission: createAiAdmission({ binding: credentials.binding, localServer, audit, send, app: version, onSent }), audit, app: version,
    docPath: id => openDocs.get(id)?.path ?? openDocs.get(id)?.dir ?? undefined });
  const mcp = createAiMcp({ on: () => current()['ai.on'], confirm, window, openDocs, propose: sessions.offer,
    audit: async row => (await audit.append({ v: 1, ts: new Date().toISOString(), app: version, event: 'mcp_call', ...row }))?.ok === true });
  for (const event of ['will-quit', 'render-process-gone']) app.on(event, () => { void mcp.stop(); }); // closing removes the socket before stop returns
  const setup = createAiSetup({ table, read: current, write: save, confirm, off: () => { void mcp.stop(); return sessions.off(); } });

  // Every document request: the assistant is on and main knows the document as open.
  const forDoc = run => async request => {
    if (!current()['ai.on']) return { error: 'off' };
    if (typeof request?.docId !== 'string' || !openDocs.has(request.docId)) return { error: 'This document is not open.' };
    return run(request.docId, request);
  };
  // Use the live editor, not the preview payload, so a late turn never enters history after an edit.
  const editorState = async () => {
    try { return await window().webContents.mainFrame.executeJavaScript('JSON.stringify([curDoc.id, VIEW, editorRevision, snap()])'); }
    catch { return null; }
  };
  const movedSince = async before => {
    try { return await window().webContents.mainFrame.executeJavaScript(`aiMovedSince(${JSON.stringify(JSON.parse(before).slice(0, 3))})`) === true; }
    catch { return false; }
  };
  const exclusions = new Map(); // voluntary exclusions live only as long as this open document
  const liveModel = async (docId, proposing) => {
    const data = JSON.parse(await window().webContents.mainFrame.executeJavaScript('JSON.stringify([curDoc.id, VIEW, editorRevision, snap(), aiView(M)])'));
    if (data[0] !== docId || (proposing && data[1] !== 'logical')) throw new Error('Not the active model');
    return { expectedState: JSON.stringify(data.slice(0, 4)), namespace: data[1], model: proposing ? JSON.parse(data[3]) : data[4] };
  };

  const handlers = {
    ...credentials.handlers,
    'ai:setKey': keyChange(credentials.handlers['ai:setKey']),
    'ai:revokeKey': keyChange(credentials.handlers['ai:revokeKey']),
    'ai:hostedModels': async provider => {
      if (provider === null) { clearCatalog(); return { ok: true }; }
      if (typeof provider !== 'string' || provider === 'local' || !TARGETS[provider]?.enabled || profileBlocked(provider)) return { error: 'refused' };
      clearCatalog();
      const check = catalog = { provider, id: randomUUID(), controller: new AbortController() };
      const binding = await credentials.binding(provider);
      if (catalog !== check) return { error: 'changed' };
      if (!binding) return { error: 'unavailable' };
      const result = await fetchCatalog(provider, binding, check.controller.signal);
      if ((await credentials.binding(provider))?.value !== binding.value || catalog !== check) return { error: 'changed' };
      if (!result.models?.length) return result;
      Object.assign(check, { models: new Set(result.models.map(m => m.id)), key: binding.value });
      return { ...result, catalogId: check.id };
    },
    'ai:exclusions': forDoc(async (docId, { exclude }) => {
      if (exclude !== undefined) {
        const live = await liveModel(docId, false).catch(() => null);
        if (!current()['ai.on'] || !openDocs.has(docId) || !live?.model.e.some(e => e.id === exclude)) return { error: 'Choose a table in the open model.' };
        const ids = exclusions.get(docId) || new Set();
        ids.add(exclude); exclusions.set(docId, ids); sessions.cancel(docId);
      }
      return { ids: [...(exclusions.get(docId) || [])] };
    }),
    // Raw overrideIds and policy switches remain ignored. A one-request candidate is checked against the live model.
    'ai:preview': forDoc(async (docId, { model, scope, provider, modelName, mode, namespace, question, descriptions, shareOnce, catalogId, spec, retry, composerState, reviewFix }) => {
      if (spec !== undefined && provider !== 'local') return { error: 'Attachments require Local.' };
      const localPort = provider === 'local' && localServer().port;
      let catalogValid;
      if (provider !== 'local') {
        const check = catalog;
        if (!check?.models?.has(modelName) || check.id !== catalogId || check.provider !== provider ||
            (await credentials.binding(provider))?.value !== check.key || check !== catalog || !openDocs.has(docId))
          return { error: 'Model list changed. Choose the provider and model again.' };
        catalogValid = key => check === catalog && key.value === check.key;
      }
      const excludedIds = exclusions.get(docId);
      const readLive = composerState || spec || excludedIds ? async () => {
        const live = await liveModel(docId, mode === 'propose');
        if (composerState && composerState !== live.expectedState || provider === 'local' && localServer().port !== localPort) return null;
        return live;
      } : undefined;
      return sessions.preview(docId, { personality: savedPersonality ?? '', model, scope: Array.isArray(scope) ? new Set(scope) : scope, provider, modelName, mode, namespace, question, descriptions,
        spec, retry, excludedIds, shareOnce, catalogValid, readLive, composer: !!composerState, reviewFix: composerState ? reviewFix : undefined });
    }),
    'ai:send': forDoc((docId, { previewId, intent }) => {
      const frame = window().webContents.mainFrame;
      return sessions.send(docId, previewId, editorState, movedSince, text => {
        if (frame === window()?.webContents.mainFrame) frame.send('ai:partial', docId, previewId, text);
      }, intent === 'direct' || intent === 'reviewed' ? intent : null);
    }),
    'ai:acknowledge': forDoc((docId, { previewId }) => sessions.acknowledge(docId, previewId, editorState)),
    'ai:claim': forDoc((docId, { proposalId, model }) => sessions.claim(docId, { proposalId, model })),
    'ai:reject': forDoc((docId, { proposalId }) => sessions.reject(docId, { proposalId })),
    'ai:cancel': forDoc(docId => { sessions.cancel(docId); return { ok: true }; }),
    // The page must see an unsaved Turn off as off, and still offer it so the save can be retried.
    'options:get': async () => pageOptions(latched ? { ...current(), 'ai.unsaved': true } : current()),
    'ai:personality': async () => !current()['ai.on'] ? { error: 'off' } : savedPersonality === undefined ? { error: 'unreadable' } : { text: savedPersonality },
    'ai:setPersonality': async text => {
      if (!current()['ai.on']) return { error: 'off' };
      if (typeof text !== 'string' || text.length > PERSONALITY_MAX) return { error: 'Keep it to 2000 characters or fewer.' };
      if (!validText(text)) return { error: 'Enter plain text, then save.' };
      if (redactQuestion(text) !== text) return { error: 'Remove the key or password, then save.' };
      if (savedPersonality === text) return { text };
      try {
        const temp = `${personalityFile}.${randomBytes(8).toString('hex')}.tmp`;
        fs.writeFileSync(temp, JSON.stringify(text), { mode: 0o600, flag: 'wx' });
        try { fs.renameSync(temp, personalityFile); } catch (e) { fs.rmSync(temp, { force: true }); throw e; }
      } catch { return { error: 'Could not save. Your last saved version is still in use.' }; }
      savedPersonality = text;
      void sessions.restart(); // invalidates synchronously, writes the metadata-only audit rows asynchronously
      return { text };
    },
    'ai:enable': () => setup.enable(),
    'ai:acceptTerms': provider => setup.acceptTerms(provider),
    'ai:turnOff': async () => {
      cancelLocal();
      clearCatalog();
      const reply = await setup.turnOff();
      if (reply.error) latched = true;
      return reply;
    },
    // With no port, reads it. The Local server is always on 127.0.0.1; only its port is chosen here.
    'ai:port': async ({ port } = {}) => {
      if (!current()['ai.on']) return { error: 'off' };
      if (port === undefined) return { ok: true, port: current()['ai.localPort'] };
      if (!Number.isInteger(port) || port < 1 || port > 65535) return { error: 'Enter a port from 1 to 65535.' };
      const saved = current();
      if (port === saved['ai.localPort']) return { ok: true };
      try { save({ ...saved, 'ai.localPort': port, 'ai.localModel': '' }); cancelLocal(); return { ok: true }; } catch { return { error: 'Cannot save the options.' }; }
    },
    'ai:cancelLocalCheck': cancelLocal,
    'ai:localModels': async () => {
      const endpoint = await credentials.binding('local');
      if (!endpoint) return { error: 'Accept Local terms first.' };
      if (finding) return { error: 'A local connection check is already running.' };
      const check = finding = new AbortController();
      discovered = undefined;
      try {
        for (const port of endpoint.port ? [endpoint.port] : LOCAL_DISCOVERY_PORTS) {
          const target = { ...endpoint, port }, result = await localModels(target, check.signal);
          if (!await credentials.binding('local') || check.signal.aborted || endpoint.port !== localServer().port)
            return { error: 'Local settings changed. Check the connection again.' };
          if (result.models?.length) { discovered = { target, models: result.models }; return result; }
        }
        return { models: [] };
      } finally { finding = undefined; }
    },
    'ai:useLocalModel': async model => {
      const endpoint = await credentials.binding('local'), selection = discovered;
      if (!endpoint || finding || !selection?.models.includes(model) || (endpoint.port && endpoint.port !== selection.target.port))
        return { error: 'Find the model again before testing it.' };
      const check = finding = new AbortController();
      const signal = AbortSignal.any([check.signal, AbortSignal.timeout(60_000)]);
      try {
        if (!await testLocalModel(selection.target, model, signal)) return { error: 'The local model did not answer.' };
        if (!await credentials.binding('local') || signal.aborted || endpoint.port !== localServer().port)
          return { error: 'Local settings changed. Find models again.' };
        save({ ...current(), 'ai.localPort': selection.target.port, 'ai.localModel': model });
        return { ok: true };
      } catch { return { error: 'Cannot save the options.' }; } finally { finding = undefined; }
    },
    'ai:localModel': async model => {
      const endpoint = await credentials.binding('local');
      if (!endpoint?.port || !selectableModel(model)) return { error: 'Save the local port and enter a valid model name.' };
      try { save({ ...current(), 'ai.localModel': model }); cancelLocal(); return { ok: true }; } catch { return { error: 'Cannot save the options.' }; }
    },
    'ai:mcp': () => mcp.configure(),
    'ai:mcpPropose': () => mcp.allowProposals(),
    'ai:mcpShared': async () => mcp.shared(),
    'ai:clearLog': () => audit.confirmClear(dialog, window()),
  };
  return { handlers, closeDoc: id => { exclusions.delete(id); return sessions.close(id); } };
}

module.exports = { createAiHandlers };
