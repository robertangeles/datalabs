// The caller assembles the current user turn and owns transport and the active credential.
const { redact, redactQuestion } = require('./ai-redact');
const { instructionFor, PROPOSAL_FORMAT, OPENAI_PROPOSE, OPENAI_SELECT, OPENAI_PROPOSAL_FORMAT } = require('./ai-payload');
function checkedText(value) {
  if (typeof value !== 'string') throw new TypeError('Expected text in the user turn or history');
  return value;
}

function jsonRequest(path, data, headers = {}) {
  return { path, body: JSON.stringify(data), headers: { 'content-type': 'application/json', ...headers } };
}

const simpleModel = model => typeof model === 'string' && model.length > 0 && model.length <= 100 && !/[^\w.:-]/.test(model) && model !== '.' && !model.includes('..');
const selectableModel = model => typeof model === 'string' && model.length <= 64 &&
  (simpleModel(model) || /^[\w-][\w.-]*\/[\w-][\w.:-]*$/.test(model) && !model.includes('..') && !/[^\w.:/-]/.test(model)) && redactQuestion(model) === model;

function requester(build, validModel = simpleModel) {
  return (payload, history, model, mode, question, target, specification, lane) => {
    if (!validModel(model)) throw new TypeError('Invalid model name');
    if (mode !== 'ask' && mode !== 'propose') throw new TypeError('Invalid assistant mode');
    const instruction = instructionFor(mode, question, history, target, specification, lane);
    const messages = history.flatMap(({ question, answerText }) => [
      { role: 'user', content: checkedText(question) }, { role: 'assistant', content: checkedText(answerText) },
    ]);
    messages.push({ role: 'user', content: checkedText(payload) });
    return build(model, instruction, messages, mode, lane);
  };
}

const list = value => Array.isArray(value) ? value : [];
const hasText = value => typeof value === 'string' && value.trim() !== '';
const failure = (kind, msg) => ({ error: { class: kind, msg } });
const refused = () => failure('refused', 'Provider refused the request');
const reply = text => hasText(text) ? { text } : failure('empty', 'Provider returned no text');

function parser(read) {
  const parse = (status, bodyText, key, mode) => {
    const ok = status >= 200 && status < 300;
    let data;
    // Drop oversized error detail instead of parsing a truncated JSON body.
    if (hasText(bodyText) && (ok || Buffer.byteLength(bodyText) <= 2048)) {
      try { data = JSON.parse(bodyText); }
      catch {
        if (ok) return failure('server', 'Provider returned malformed JSON. Preview and send again.');
      }
    }
    if (ok) {
      const result = read(data);
      if (typeof result.text !== 'string') return result;
      const text = redact(result.text, key);
      // A masked operation would change the model to the mask, so the whole proposal is refused. JSON escapes can hide a key.
      if (mode === 'propose') {
        const plain = result.text.replace(/\\(?:u([\da-f]{4})|\/)/gi, (_, hex) => hex ? String.fromCharCode(parseInt(hex, 16)) : '/');
        if (text !== result.text || redact(plain, key) !== plain) return failure('invalid', 'The proposal looked like it contained a key or password, so it was refused.');
      }
      return { text };
    }
    // Redact the complete field before truncating, never the raw response body.
    const message = data?.error?.message ?? data?.error;
    let detail = hasText(message) ? redact(message, key) : '';
    // A refused key gets our own words: providers can quote a partly masked key.
    if (status === 401 || ((status === 400 || status === 403) && /api[ _-]?key/i.test(detail))) {
      return failure('auth', `HTTP ${status}: the provider refused the API key. Check the key in AI Assistant setup.`);
    }
    // Any other error that looks like it shows a masked key, or its last characters, loses its detail.
    if (/\*{3}|•{3}|\w(\.{3}|…)\w/.test(detail) || (key && detail.includes(key.slice(-4)))) detail = '';
    if ([500, 502, 503, 504].includes(status)) detail = 'Server error. Wait a moment and send it again.' + (detail ? ` ${detail}` : '');
    const kind = status >= 300 && status < 400 ? 'redirect'
      : status === 401 || status === 403 ? 'auth'
      : status === 413 ? 'toolarge' : status === 429 ? 'rate' : 'server';
    return failure(kind, (`HTTP ${status}` + (detail ? `: ${detail}` : '')).slice(0, 300));
  };
  // Fail closed: a thrown error can quote the key, so nothing from it or the reply gets out.
  return (status, bodyText, key, mode) => {
    try { return parse(status, bodyText, key, mode); } catch { return failure('server', 'Provider reply withheld'); }
  };
}

const completion = (path, local) => requester((model, instruction, messages, mode) => jsonRequest(path, {
  model, stream: local && mode === 'ask', messages: [{ role: 'system', content: instruction }, ...messages],
  // Only launchers for servers that support array schemas should set this capability.
  ...(local && mode === 'propose' && process.env.ARCHOS_AI_LOCAL_JSON_SCHEMA === '1' && { response_format: PROPOSAL_FORMAT }),
}), selectableModel);
const chatRequest = (model, instruction, messages, extra) => jsonRequest('/v1/chat/completions',
  { model, stream: false, messages: [{ role: 'system', content: instruction }, ...messages], ...extra });
const WIRES = {
  chat: {
    request: requester((model, instruction, messages) => chatRequest(model, instruction, messages)),
    parse: parser(data => {
      const choice = list(data?.choices)[0], message = choice?.message;
      if (hasText(message?.refusal)) return reply(message.refusal);
      return choice?.finish_reason === 'content_filter' ? refused() : reply(message?.content);
    }),
  },
};

WIRES.local = { request: completion('/v1/chat/completions', true), parse: WIRES.chat.parse };
WIRES.openrouter = {
  request: completion('/api/v1/chat/completions', false),
  parse: (status, ...args) => status > 200 && status < 300 ? failure('server', `HTTP ${status}`) : WIRES.chat.parse(status, ...args),
};
WIRES.openai = { parse: WIRES.chat.parse, request: requester((model, instruction, messages, mode, lane) => {
  // shortcut: only the documented model family; add capability data when more models need JSON mode.
  const proposalEnvelope = mode === 'propose' && /^gpt-4\.1-mini(?:-2025-04-14)?$/.test(model);
  return proposalEnvelope
    ? { ...chatRequest(model, lane === 'select' ? OPENAI_SELECT : OPENAI_PROPOSE, messages, { response_format: OPENAI_PROPOSAL_FORMAT }), proposalEnvelope }
    : chatRequest(model, instruction, messages);
}) };

const hostedTarget = (wire, host, path) => Object.freeze({ wire, host, port: 443, path, auth: 'bearer', enabled: true });

// K-NET-1: main must bind credentials to this exact provider/host pair before sending.
const TARGETS = Object.freeze({
  __proto__: null,
  openai: hostedTarget('openai', 'api.openai.com', '/v1/chat/completions'),
  openrouter: hostedTarget('openrouter', 'openrouter.ai', '/api/v1/chat/completions'),
  // The transport accepts only a literal loopback host and a user-configured port.
  local: Object.freeze({ wire: 'local', path: '/v1/chat/completions', enabled: true }),
});

const terms = (provider, training, retention, sourceUrl, details = {}) => Object.freeze({
  provider, version: 1, text: `${training}\n${retention}`, sourceUrl, checked: '2026-12-21', verified: true, ...details,
});

const OPENROUTER_ROUTING_NOTICE = 'OpenRouter picks which company runs this model. If one fails, it may try another, so more than one may receive this request. Their data policies differ. Your OpenRouter privacy settings apply.';
const PROVIDER_TERMS = Object.freeze({
  __proto__: null,
  openai: terms('openai', 'OpenAI does not train on API inputs or outputs unless you opt in.',
    'Abuse monitoring logs are normally retained for up to 30 days.', 'https://developers.openai.com/api/docs/guides/your-data'),
  openrouter: terms('openrouter', 'OpenRouter routes requests to model providers. Their training and retention policies vary by endpoint.',
    `OpenRouter may retain prompts if you opt in or for safety or legal reasons.\n${OPENROUTER_ROUTING_NOTICE}`,
    'https://openrouter.ai/docs/guides/privacy/data-collection', { version: 2, checked: '2026-12-26', retentionSourceUrl: 'https://openrouter.ai/privacy' }),
  local: terms('local', 'DataLabs sends requests only to the server on this computer.',
    'That local server may log them or forward them elsewhere. Check its settings.', 'https://docs.ollama.com/faq', { version: 2 }),
});

// Selecting another hosted provider must never switch the single-install app off the broker.
const singleInstall = () => process.platform === 'linux' && process.env.ARCHOS_AI_SINGLE_INSTALL === '1';
const profileBlocked = provider => provider === 'openrouter' && singleInstall() && process.env.ARCHOS_AI_SINGLE_OPENROUTER !== '1';
const supported = id => Object.hasOwn(TARGETS, id);
const pageCards = table => Object.fromEntries(Object.entries(table).filter(([id]) => supported(id) && !profileBlocked(id)));
function pageOptions(options) {
  if (!options) return options;
  const terms = options['ai.terms'] ?? {};
  return { ...options, 'ai.retired': Object.keys(terms).some(id => !supported(id)), 'ai.terms': pageCards(terms) };
}

function isProviderSelectable(provider, route = provider) {
  if (typeof provider !== 'string' || typeof route !== 'string' || TARGETS[provider]?.enabled !== true || profileBlocked(provider)) return false;
  const row = PROVIDER_TERMS[route];
  return row?.provider === provider && row.verified === true;
}

const DAY_MS = 86_400_000;
function isTermsDateCurrent(checked, nowMs) {
  if (typeof checked !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(checked) || !Number.isFinite(nowMs)) return false;
  const date = new Date(`${checked}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== checked) return false;
  const age = Math.floor(nowMs / DAY_MS) - date.getTime() / DAY_MS;
  return age >= 0 && age <= 90;
}

module.exports = { WIRES, TARGETS, PROVIDER_TERMS, OPENROUTER_ROUTING_NOTICE, singleInstall, profileBlocked, pageCards, pageOptions, isProviderSelectable, isTermsDateCurrent, selectableModel };
