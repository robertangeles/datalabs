// MCP server switch for AI Assistant: off on every run, and the user starts it and allows each client in main's own dialogs.
const { createMcpServer } = require('./mcp-server.js');
const WARNING = 'Once your AI client has this, DataLabs cannot control where it goes.';

// on() is the live ai.on; confirm() is ai-main's native dialog, where Cancel is the default.
function createAiMcp({ on, confirm }) {
  let asking = false, epoch = 0;
  const mcp = createMcpServer({ approve: async (name, signal) => await confirm({ signal, message: `Allow MCP client “${name}”?`,
    detail: `Client names are self-reported. ${WARNING}`, button: 'Allow this connection' }) && mcp.running && on() && !signal.aborted });
  const stop = () => { epoch++; return mcp.stop(); };

  async function configure() {
    if (process.platform !== 'linux') return { error: 'The MCP server is available on Linux only.' };
    if (!on()) return { error: 'Turn on the AI Assistant first.' };
    if (asking) return {};
    asking = true;
    const mine = epoch, wasRunning = mcp.running, button = wasRunning ? 'Stop MCP server' : 'Start MCP server';
    try {
      const yes = await confirm({ message: `${button}?`, button, detail: wasRunning ? 'The connected client will be disconnected.'
        : `The server is local and stays on only for this run. No tools are exposed yet. ${WARNING}` });
      // Turning the assistant off while the question was open wins over a late Start.
      if (yes && mine === epoch && on()) await (wasRunning ? stop() : mcp.start());
      return {};
    } catch { return { error: 'Cannot start the private MCP socket. Check whether another DataLabs instance is using it.' }; } finally { asking = false; }
  }
  return { configure, stop };
}

module.exports = { createAiMcp };
