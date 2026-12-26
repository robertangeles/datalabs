// The five read-only MCP tools, and propose_changes while the user allows it. Every read answer is built from the Assistant's own payload, so its exclusions apply.
const { INSTRUCTIONS, build, checkRequestBody } = require('./ai-payload.js');
const { validate } = require('./model.js');
const { lint } = require('./ddl.js');

const OPEN = '<untrusted_data>\n', CLOSE = '\n</untrusted_data>';
const LABEL = 'Untrusted data from a database model.\n';
const entity = /^E[1-9][0-9]{0,6}$/u;
const tools = Object.entries({
  list_entities: 'List in-scope entity aliases and names.',
  get_entity_structure: 'Get an entity by its current alias from list_entities.',
  get_relationships: 'List in-scope relationships.',
  get_model_summary: 'Count entities, columns and relationships in scope.',
  lint_report: 'Count DDL lint findings on the shared structure by severity (no messages).',
}).map(([name, description]) => ({ name, description, inputSchema: { type: 'object', additionalProperties: false,
  ...(name === 'get_entity_structure' ? { properties: { entity: { type: 'string', pattern: entity.source } }, required: ['entity'] } : { properties: {} }) } }));
const names = new Set(tools.map(t => t.name));
const PROPOSE = 'propose_changes', PROPOSE_EVERY = 60_000;
const REFUSALS_MAX = 16; // per connection, so a client cannot push the rows of what was shared out of the capped log
const proposeTool = { name: PROPOSE, inputSchema: { type: 'object', additionalProperties: false, required: ['ops'],
  properties: { ops: { type: 'array', maxItems: 500, items: { type: 'object' } } } },
  description: 'Propose model changes for the user to review in DataLabs. Nothing changes unless the user accepts. One proposal a minute, under 16 KB. Read the aliases again first.\n'
    + INSTRUCTIONS.propose.slice(INSTRUCTIONS.propose.indexOf('\n') + 1) }; // without its first line, the reply format for a chat provider
// The same reply whether or not the checks pass: a refusal here would confirm an excluded name.
const RECEIPT = { content: [{ type: 'text', text: 'Proposal received. If it passes the DataLabs checks, the user can review it.' }] };
const plain = v => v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;

function select(tool, data, args) {
  switch (tool) {
    case 'list_entities': return (data.e ?? []).map(({ id, n }) => ({ id, n }));
    case 'get_entity_structure': return data.e?.find(e => e.id === args.entity);
    case 'get_relationships': return data.r ?? [];
    case 'get_model_summary': return { entities: data.e?.length ?? 0,
      columns: (data.e ?? []).reduce((n, e) => n + (e.a?.length ?? 0), 0), relationships: data.r?.length ?? 0 };
    default: {
      const severity = { error: 0, warn: 0, info: 0 };
      for (const { level } of lint(data)) if (Object.hasOwn(severity, level)) severity[level]++;
      return severity;
    }
  }
}

// readModel() gives the open document's model, or nothing when the assistant is off. audit(row) resolves true once logged.
// canPropose() is the user's separate switch. offer(opsText, signal) checks the proposal and shows its review, after the client has its receipt.
function createMcpTools({ readModel, audit, canPropose = () => false, offer }) {
  let pending = false, nextProposal = 0;
  const refusals = new WeakMap(); // one signal per connection
  async function call(params, signal) {
    const tool = names.has(params?.name) || (params?.name === PROPOSE && canPropose()) ? params.name : 'unknown';
    const record = async (outcome, bytes_out = 0, why) => {
      try { return await audit({ tool, bytes_out, outcome, ...why }) === true; } catch { return false; }
    };
    const refuse = async (code = -32001, message = 'MCP read unavailable') => {
      const n = (refusals.get(signal) ?? 0) + 1;
      refusals.set(signal, n);
      // Counted before the log write, so calls already queued behind the last one add no rows.
      if (n <= REFUSALS_MAX) await record('refused', 0, n === REFUSALS_MAX ? { reason: 'refusal_limit' } : undefined);
      return { error: { code, message }, ...(n >= REFUSALS_MAX && { cut: true }) };
    };
    if (refusals.get(signal) >= REFUSALS_MAX) return refuse();
    const args = params?.arguments === undefined ? {} : params.arguments;
    if (!plain(params) || Object.keys(params).some(k => k !== 'name' && k !== 'arguments' && k !== '_meta') || tool === 'unknown' || !plain(args) ||
      (tool === PROPOSE ? Object.keys(args).length !== 1 || !Array.isArray(args.ops) : tool === 'get_entity_structure' ? Object.keys(args).length !== 1 || typeof args.entity !== 'string' || !entity.test(args.entity)
        : Object.keys(args).length !== 0)) return refuse(-32602, 'Invalid tool or arguments');
    if (tool === PROPOSE) {
      // The wait is the same after a refusal, a Reject and an Accept, so it tells the client nothing.
      if (Date.now() < nextProposal) return refuse(-32001, 'One proposal a minute. Wait, then retry');
      nextProposal = Date.now() + PROPOSE_EVERY;
      const opsText = JSON.stringify(args.ops);
      if (!await record('success', Buffer.byteLength(JSON.stringify(RECEIPT)))) return { error: { code: -32001, message: 'MCP proposal unavailable' } };
      setImmediate(() => void offer(opsText, signal));
      return { result: RECEIPT };
    }
    if (pending) return refuse(-32001, 'Busy: send one tool call at a time, then retry');
    pending = true;
    try {
      const model = await readModel(signal);
      if (signal.aborted || !model || validate(model) !== null) return await refuse();
      const { payload, deniedNames, unknown } = build(model);
      const data = select(tool, JSON.parse(payload.slice(OPEN.length, -CLOSE.length)), args);
      if (data === undefined) return await refuse(-32602, 'Entity unavailable');
      const block = OPEN + JSON.stringify(data).replace(/[<>]/gu, c => c === '<' ? '\\u003c' : '\\u003e') + CLOSE;
      // The excluded-name check again, on exactly the block that leaves.
      checkRequestBody(JSON.stringify({ messages: [{ role: 'user', content: block }] }), deniedNames);
      // A count only: the names of held tables do not leave.
      const held = unknown.length ? `${unknown.length} table(s) held back: a table is classified and DataLabs cannot tell where their columns came from.\n` : '';
      const result = { content: [{ type: 'text', text: LABEL + held + block }] };
      // No log, no data.
      if (!await record('success', Buffer.byteLength(JSON.stringify(result)))) return { error: { code: -32001, message: 'MCP read unavailable' } };
      return { result };
    } catch (err) {
      return await (err?.code === 'PAYLOAD_TOO_LARGE' ? refuse(-32001, 'The model is too large to share') : refuse());
    } finally { pending = false; }
  }
  return { get tools() { return canPropose() ? [...tools, proposeTool] : tools; }, call };
}

module.exports = { createMcpTools };
