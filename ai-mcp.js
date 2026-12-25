// MCP server switch for AI Assistant: off on every run, and the user starts it and allows each client in main's own dialogs.
const { createMcpServer } = require('./mcp-server.js');
const { createMcpTools } = require('./mcp-tools.js');
const WARNING = 'Once your AI client has this, DataLabs cannot control where it goes.';

// Fixed text run in the app page: no client input reaches it.
const SNAPSHOT = 'curDoc ? { docId: curDoc.id, model: aiView(M) } : null';

// A proposal needs the logical view, Undo on, and no other window open that a review would cover.
const PROPOSE_SNAPSHOT = "curDoc && VIEW === 'logical' && OPTS.cur['undo.max'] > 0 && !document.querySelector('dialog[open]:not(#mcp-shared)') ? { docId: curDoc.id, base: snap() } : null";

// propose() is ai-sessions' offer: it checks the operations and keeps the result for one claim. on() is the live ai.on; confirm() is ai-main's native dialog, where Cancel is the default.
function createAiMcp({ on, confirm, window, openDocs, audit, propose }) {
  let asking = false, epoch = 0, proposals = false; // proposals: the user's separate switch, off at every start
  // ai.on is read on every call, before and after asking the page.
  async function readModel(signal) {
    if (!on() || !mcp.running || signal.aborted) return;
    const open = await window().webContents.mainFrame.executeJavaScript(SNAPSHOT);
    if (on() && mcp.running && openDocs.has(open?.docId)) return open.model;
  }
  const tell = (channel, value) => { const win = window(); if (win && !win.isDestroyed()) win.webContents.send(channel, value); };
  const changed = () => tell('ai:mcpChanged');
  const canPropose = () => proposals && on() && mcp.running;
  // The page gets the review, or null for a refusal. The client hears neither.
  async function offer(opsText, signal) {
    const mine = epoch, live = () => canPropose() && mine === epoch;
    let review = null;
    try {
      const open = live() && !signal.aborted ? await window().webContents.mainFrame.executeJavaScript(PROPOSE_SNAPSHOT) : null;
      const checked = live() && openDocs.has(open?.docId) && await propose(open.docId, { base: open.base, opsText, live }, signal);
      if (checked) review = { ...open, ...checked };
    } catch { /* shown as refused */ }
    if (live()) tell('ai:mcpProposal', review);
  }
  const mcp = createMcpServer({ changed, tools: createMcpTools({ readModel, audit, canPropose, offer }), approve: async (name, signal) => await confirm({ signal, message: `Allow MCP client “${name}”?`,
    detail: `Client names are self-reported. The client can read the open model, without excluded objects.${proposals ? ' It can also propose changes for you to review.' : ''} ${WARNING}`, button: 'Allow this connection' }) && mcp.running && on() && !signal.aborted });
  const stop = () => { epoch++; proposals = false; return mcp.stop(); };

  async function configure() {
    if (process.platform !== 'linux') return { error: 'The MCP server is available on Linux only.' };
    if (!on()) return { error: 'Turn on the AI Assistant first.' };
    if (asking) return {};
    asking = true;
    const mine = epoch, wasRunning = mcp.running, button = wasRunning ? 'Stop MCP server' : 'Start MCP server';
    try {
      const yes = await confirm({ message: `${button}?`, button, detail: wasRunning ? 'The connected client will be disconnected.'
        : `The server is local and stays on only for this run. An approved client can read the open model, without excluded objects. ${WARNING}` });
      // Turning the assistant off while the question was open wins over a late Start.
      if (yes && mine === epoch && on()) { proposals = false; await (wasRunning ? stop() : mcp.start()); }
      return {};
    } catch { return { error: 'Cannot start the private MCP socket. Check whether another DataLabs instance is using it.' }; } finally { asking = false; }
  }
  // The separate switch: turning it on needs the user's click in main's dialog; turning it off also voids a waiting review.
  async function allowProposals() {
    if (!on() || !mcp.running) return { error: 'Start the MCP server first.' };
    if (proposals) { proposals = false; epoch++; changed(); return {}; }
    if (asking) return {};
    asking = true;
    const mine = epoch;
    try {
      const yes = await confirm({ message: 'Allow change proposals?', button: 'Allow proposals',
        detail: 'A connected AI client can propose changes to the open model until you stop the server. You review each one, and nothing changes unless you accept it.' });
      if (yes && mine === epoch && on() && mcp.running) { proposals = true; changed(); }
      return {};
    } finally { asking = false; }
  }
  // What the connected client received, for the page to show. Nothing once the assistant is off.
  const shared = () => on() ? { running: mcp.running, proposals: canPropose(), ...mcp.shared() } : { running: false, proposals: false, connected: false, results: [] };
  return { configure, allowProposals, stop, shared };
}

module.exports = { createAiMcp };
