const { contextBridge, ipcRenderer } = require('electron');

// The only surface the page can reach. One entry per main-process handler.
const call = ch => arg => ipcRenderer.invoke(ch, arg);

// Only a real gesture on the open composer can authorize an Assistant request.
let composerEvent, submission, permit, serial = 0;
for (const type of ['click', 'keydown']) window.addEventListener(type, event => {
  composerEvent = event.isTrusted && (type === 'click' ? event.detail < 2 :
    event.key === 'Enter' && !event.repeat && !event.shiftKey && !event.isComposing) ? event : null;
}, true);
function takeComposerEvent(selector) {
  if (!composerEvent?.eventPhase || !composerEvent.target?.closest?.(`#ai-chat[open] ${selector}:not([hidden]):not(:disabled)`)) return false;
  composerEvent = null;
  return true;
}
function beginAiSend(docId, state) {
  if (typeof docId !== 'string' || typeof state !== 'string' || !takeComposerEvent(composerEvent?.type === 'click' ? '#ai-compose-send' : '#ai-compose-question')) return;
  const value = id => document.getElementById(id)?.value;
  permit = null;
  submission = { token: ++serial, deadline: performance.now() + 60_000, docId, state, provider: value('ai-compose-provider'),
    model: value(value('ai-compose-provider') === 'local' ? 'ai-compose-local' : 'ai-compose-hosted')?.trim(), question: value('ai-compose-question') };
  return submission.token;
}
async function previewAi(request, token) {
  const dispatch = submission;
  const matches = dispatch && dispatch.token === token;
  if (matches) submission = null;
  const trusted = matches && performance.now() < dispatch.deadline && request?.docId === dispatch.docId && request.question === dispatch.question &&
    request.provider === dispatch.provider && request.modelName === dispatch.model;
  if (token !== undefined && !trusted) return { error: 'Not sent. Send it again.' };
  const result = await ipcRenderer.invoke('ai:preview', { ...request, composerState: trusted ? dispatch.state : null });
  if (trusted && result.previewId && serial === token) permit = { docId: request.docId, previewId: result.previewId, direct: result.direct, deadline: dispatch.deadline };
  return result;
}
contextBridge.exposeInMainWorld('api', {
  open: call('file:open'), openRecent: call('file:openRecent'), save: call('file:save'), exportText: call('file:export'), exportMany: call('file:exportMany'), qlSave: call('ql:save'), qlOpen: call('ql:open'),
  recents: call('recent:list'), pickModel: call('file:pick'), mergeWrite: call('file:mergeWrite'), saveReport: call('report:save'), reportDir: call('report:dir'), reportPickDir: call('report:pickDir'), reportWrite: call('report:write'), saveImage: call('image:save'), openText: call('text:open'), projectNew: call('project:new'), projectOpen: call('project:open'), projectStartup: call('project:startup'), projectRecent: call('project:recent'), projectOpenRecent: call('project:openRecent'), projectReveal: call('project:reveal'), projectSummary: call('project:summary'), examplesList: call('examples:list'), examplesChoose: call('examples:choose'), examplesOpen: call('examples:open'),
  optionsGet: call('options:get'), optionsSet: call('options:set'),
  // Handlers exist only in an unpackaged preview launch (main.js). The page can only ask; main owns the wording, the confirmation, the version and the time.
  ai: {
    enable: () => ipcRenderer.invoke('ai:enable'), acceptTerms: provider => ipcRenderer.invoke('ai:acceptTerms', provider), turnOff: () => ipcRenderer.invoke('ai:turnOff'),
    status: provider => ipcRenderer.invoke('ai:status', { provider }), setKey: (provider, key) => ipcRenderer.invoke('ai:setKey', { provider, key }),
    revokeKey: provider => ipcRenderer.invoke('ai:revokeKey', { provider }), clearLog: () => ipcRenderer.invoke('ai:clearLog'),
    port: port => ipcRenderer.invoke('ai:port', { port }), mcp: () => ipcRenderer.invoke('ai:mcp'),
    localModels: () => ipcRenderer.invoke('ai:localModels'), localModel: call('ai:localModel'), useLocalModel: call('ai:useLocalModel'),
    hostedModels: call('ai:hostedModels'), onKeyChanged: cb => { ipcRenderer.on('ai:keyChanged', (_event, provider) => cb(provider)); },
    cancelLocalCheck: () => ipcRenderer.invoke('ai:cancelLocalCheck'),
    mcpShared: () => ipcRenderer.invoke('ai:mcpShared'), onMcpChanged: cb => { ipcRenderer.on('ai:mcpChanged', () => cb()); },
    personality: () => ipcRenderer.invoke('ai:personality'), setPersonality: text => ipcRenderer.invoke('ai:setPersonality', text),
    mcpPropose: () => ipcRenderer.invoke('ai:mcpPropose'), onMcpProposal: cb => { ipcRenderer.on('ai:mcpProposal', (_event, review) => cb(review)); },
    exclusions: (docId, exclude) => ipcRenderer.invoke('ai:exclusions', { docId, exclude }),
    onPartial: cb => { ipcRenderer.on('ai:partial', (_event, docId, id, text) => cb(docId, id, text)); },
    beginSend: beginAiSend, preview: previewAi,
    send: (docId, previewId) => {
      let intent;
      if (permit && permit.docId === docId && permit.previewId === previewId) {
        if (permit.direct ? performance.now() < permit.deadline : takeComposerEvent('#ai-compose-confirm')) {
          intent = permit.direct ? 'direct' : 'reviewed';
          permit = null;
        }
      }
      return ipcRenderer.invoke('ai:send', { docId, previewId, intent });
    },
    onSent: cb => { ipcRenderer.on('ai:sent', (_event, id) => cb(id)); },
    acknowledge: (docId, previewId) => ipcRenderer.invoke('ai:acknowledge', { docId, previewId }),
    claim: (docId, proposalId, model) => ipcRenderer.invoke('ai:claim', { docId, proposalId, model }), cancel: docId => ipcRenderer.invoke('ai:cancel', { docId }),
    reject: (docId, proposalId) => ipcRenderer.invoke('ai:reject', { docId, proposalId }),
  },
  recoverySave: call('recovery:save'), recoveryLoad: call('recovery:load'), recoveryClear: call('recovery:clear'),
  confirm: call('dialog:confirm'), info: call('dialog:info'), sqlDefault: call('sql:default'), sqlPick: call('sql:pick'), sqlWrite: call('sql:write'), rdfDir: call('rdf:dir'), rdfPick: call('rdf:pick'), rdfWrite: call('rdf:write'),
  setDirty: call('app:dirty'), closeNow: call('app:closeNow'), closeAbort: call('app:closeAbort'), quit: call('app:quit'), user: call('app:user'), docClosed: call('app:docClosed'), ask3: call('dialog:ask3'),
  repoInfo: call('repo:info'), repoIdentity: call('repo:identity'), repoChooseInit: call('repo:chooseInit'), repoChooseOpen: call('repo:chooseOpen'), repoStatus: call('repo:status'),
  repoCommit: call('repo:commit'), repoLog: call('repo:log'), repoTag: call('repo:tag'), repoUntag: call('repo:untag'), repoReadAt: call('repo:readAt'), repoClose: call('repo:close'), repoActivate: call('repo:activate'),
  repoRemotes: call('repo:remotes'), repoAddRemote: call('repo:addRemote'), repoRemoveRemote: call('repo:removeRemote'), repoSync: call('repo:sync'), repoPush: call('repo:push'), repoPull: call('repo:pull'),
  repoConflicts: call('repo:conflicts'), repoResolve: call('repo:resolve'), repoAbortMerge: call('repo:abortMerge'), repoBranches: call('repo:branches'), repoNewBranch: call('repo:newBranch'), repoSwitchBranch: call('repo:switchBranch'), repoMergeBranch: call('repo:mergeBranch'), repoDeleteBranch: call('repo:deleteBranch'), repoLocks: call('repo:locks'), repoLock: call('repo:lock'), repoChooseClone: call('repo:chooseClone'),
  macroRun: call('macro:run'), macroView: call('macro:view'), macroList: call('macro:list'), macroSave: call('macro:save'), macroDelete: call('macro:delete'), macroOpen: call('macro:open'),
  reverseSqlite: call('db:reverseSqlite'), reverseDb: call('db:reverse'), listSchemas: call('db:schemas'), importDdl: call('ddl:import'),
  onCloseRequest: cb => ipcRenderer.on('app:closeRequest', cb),
});
