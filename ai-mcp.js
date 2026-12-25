// MCP server switch for AI Assistant: off on every run, and the user starts it and allows each client in main's own dialogs.
const { createMcpServer } = require('./mcp-server.js');
const { createMcpTools } = require('./mcp-tools.js');
const WARNING = 'Once your AI client has this, DataLabs cannot control where it goes.';

// Fixed text run in the app page: no client input reaches it.
const SNAPSHOT = 'curDoc ? { docId: curDoc.id, model: M } : null';

// on() is the live ai.on; confirm() is ai-main's native dialog, where Cancel is the default.
function createAiMcp({ on, confirm, window, openDocs, audit }) {
  let asking = false, epoch = 0;
  // ai.on is read on every call, before and after asking the page.
  async function readModel(signal) {
    if (!on() || !mcp.running || signal.aborted) return;
    const open = await window().webContents.mainFrame.executeJavaScript(SNAPSHOT);
    if (on() && mcp.running && openDocs.has(open?.docId)) return open.model;
  }
  const changed = () => { const win = window(); if (win && !win.isDestroyed()) win.webContents.send('ai:mcpChanged'); };
  const mcp = createMcpServer({ changed, tools: createMcpTools({ readModel, audit }), approve: async (name, signal) => await confirm({ signal, message: `Allow MCP client “${name}”?`,
    detail: `Client names are self-reported. The client can read the open model, without excluded objects. ${WARNING}`, button: 'Allow this connection' }) && mcp.running && on() && !signal.aborted });
  const stop = () => { epoch++; return mcp.stop(); };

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
      if (yes && mine === epoch && on()) await (wasRunning ? stop() : mcp.start());
      return {};
    } catch { return { error: 'Cannot start the private MCP socket. Check whether another DataLabs instance is using it.' }; } finally { asking = false; }
  }
  // What the connected client received, for the page to show. Nothing once the assistant is off.
  const shared = () => on() ? { running: mcp.running, ...mcp.shared() } : { running: false, connected: false, results: [] };
  return { configure, stop, shared };
}

module.exports = { createAiMcp };
