// The caller assembles the current user turn and owns transport and the active credential.
const { redact, redactQuestion } = require('./ai-redact');
const { instructionFor, PROPOSAL_FORMAT, OPENAI_PROPOSE, OPENAI_PROPOSAL_FORMAT } = require('./ai-payload');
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
  return (payload, history, model, mode, question, target, specification) => {
    if (!validModel(model)) throw new TypeError('Invalid model name');
    if (mode !== 'ask' && mode !== 'propose') throw new TypeError('Invalid assistant mode');
    const instruction = instructionFor(mode, question, history, target, specification);
    const messages = history.flatMap(({ question, answerText }) => [
      { role: 'user', content: checkedText(question) }, { role: 'assistant', content: checkedText(answerText) },
    ]);
    messages.push({ role: 'user', content: checkedText(payload) });
    return build(model, instruction, messages, mode);
  };
}

const list = value => Array.isArray(value) ? value : [];
const hasText = value => typeof value === 'string' && value.trim() !== '';
const failure = (kind, msg) => ({ error: { class: kind, msg } });
const refused = () => failure('refused', 'Provider refused the request');
const reply = text => hasText(text) ? { text } : failure('empty', 'Provider returned no text');
const GEMINI_BLOCKED = new Set(['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY']);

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
    // Redact the complete field before truncating, never the raw response body. xAI sends the error as a plain string.
    const message = data?.error?.message ?? data?.error;
    let detail = hasText(message) ? redact(message, key) : '';
    // A refused key gets our own words: providers quote it partly masked (OpenAI), and xAI and Google answer 400.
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
  anthropic: {
    request: requester((model, system, messages) => jsonRequest('/v1/messages',
      { model, max_tokens: 4096, stream: false, system, messages }, { 'anthropic-version': '2026-10-21' })),
    parse: parser(data => {
      const text = list(data?.content).filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text).join('');
      return !hasText(text) && data?.stop_reason === 'refusal' ? refused() : reply(text);
    }),
  },
  chat: {
    request: requester((model, instruction, messages) => chatRequest(model, instruction, messages)),
    parse: parser(data => {
      const choice = list(data?.choices)[0], message = choice?.message;
      if (hasText(message?.refusal)) return reply(message.refusal);
      return choice?.finish_reason === 'content_filter' ? refused() : reply(message?.content);
    }),
  },
  gemini: {
    request: requester((model, instruction, messages) => jsonRequest(`/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      systemInstruction: { parts: [{ text: instruction }] },
      contents: messages.map(({ role, content }) => ({ role: role === 'assistant' ? 'model' : 'user', parts: [{ text: content }] })),
      store: false, // opts out of Google's project logs (ai.google.dev/api/generate-content)
    })),
    parse: parser(data => {
      const reason = data?.promptFeedback?.blockReason, candidate = list(data?.candidates)[0];
      if ((reason && reason !== 'BLOCK_REASON_UNSPECIFIED') || GEMINI_BLOCKED.has(candidate?.finishReason)) return refused();
      return reply(list(candidate?.content?.parts).filter(part => !part?.thought && typeof part?.text === 'string').map(part => part.text).join(''));
    }),
  },
};

for (const [id, path] of [['local', '/v1/chat/completions'], ['openrouter', '/api/v1/chat/completions']]) {
  WIRES[id] = { request: completion(path, id === 'local'), parse: WIRES.chat.parse };
}
WIRES.openai = { parse: WIRES.chat.parse, request: requester((model, instruction, messages, mode) => {
  // shortcut: only the documented model family; add capability data when more models need JSON mode.
  const proposalEnvelope = mode === 'propose' && /^gpt-4\.1-mini(?:-2025-04-14)?$/.test(model);
  return proposalEnvelope
    ? { ...chatRequest(model, OPENAI_PROPOSE, messages, { response_format: OPENAI_PROPOSAL_FORMAT }), proposalEnvelope }
    : chatRequest(model, instruction, messages);
}) };

const hostedTarget = (wire, host, path, auth) => Object.freeze({ wire, host, port: 443, path, auth, enabled: true });

// K-NET-1: main must bind credentials to this exact provider/host pair before sending.
const TARGETS = Object.freeze({
  __proto__: null,
  anthropic: hostedTarget('anthropic', 'api.anthropic.com', '/v1/messages', 'bearer'),
  openai: hostedTarget('openai', 'api.openai.com', '/v1/chat/completions', 'bearer'),
  google: hostedTarget('gemini', 'generativelanguage.googleapis.com', '/v1beta/models/{model}:generateContent', 'x-goog-api-key'),
  xai: hostedTarget('chat', 'api.x.ai', '/v1/chat/completions', 'bearer'),
  openrouter: hostedTarget('openrouter', 'openrouter.ai', '/api/v1/chat/completions', 'bearer'),
  // Off until the destination is verified: ai-transport.js refuses every Meta send.
  meta: Object.freeze({ ...hostedTarget('chat', 'api.meta.ai', '/v1/chat/completions', 'bearer'), enabled: false }),
  // The transport accepts only a literal loopback host and a user-configured port.
  local: Object.freeze({ wire: 'local', path: '/v1/chat/completions', enabled: true }),
});

const googleTerms = 'https://ai.google.dev/gemini-api/terms';
const googleAbuseTerms = 'https://ai.google.dev/gemini-api/docs/usage-policies';
const googleLogsTerms = 'https://ai.google.dev/gemini-api/docs/logs-policy';
const metaTerms = 'https://dev.meta.ai/legal/terms-of-service';
// F10 wording (t_6a5fa374 #332). A wording change raises the card's version, so users accept it again.
const googleWarning = 'Warning: Google may use prompts and responses from unpaid or Contributor Tier use, and any datasets you share with it, to improve its products and train its models.';
const googleDetails = [
  'Human reviewers may read them; no deletion period is stated. Do not send sensitive, confidential or personal data this way.',
  'Otherwise, with Cloud Billing, Google does not use content to improve its products, and its Data Processing Addendum applies.',
  'Google keeps prompts, context and output for 55 days to check for prohibited use and for legal disclosures.',
  'DataLabs asks Google to keep no project log of its requests.',
  'In the EEA, Switzerland and UK, Paid data terms also cover unpaid quota; apps for users there must use Paid Services.',
].join('\n');
const metaWarning = 'Warning: Meta may train on inputs and outputs from Contributor (formerly Discounted) Services.';
const terms = (provider, training, retention, sourceUrl, details = {}) => Object.freeze({
  provider, version: 1, text: `${training}\n${retention}`, sourceUrl, checked: '2026-12-21', verified: true, ...details,
});

const googleCard = terms('google', googleWarning, googleDetails, googleTerms,
  { version: 4, checked: '2026-12-25', retentionSourceUrl: googleAbuseTerms, logsSourceUrl: googleLogsTerms });

// API keys do not identify a tier. The default routes use the conservative Google/Meta copy.
const PROVIDER_TERMS = Object.freeze({
  __proto__: null,
  anthropic: terms('anthropic', 'Anthropic does not use commercial API inputs or outputs to train its models by default. Related content may be used if you explicitly opt in or submit feedback or a bug report.',
    'Anthropic normally deletes API inputs and outputs within 30 days. Data flagged for Usage Policy violations may be retained for up to two years, and feedback conversations for up to five years.',
    'https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training', {
      version: 2, checked: '2026-12-25',
      retentionSourceUrl: 'https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data',
    }),
  openai: terms('openai', 'OpenAI does not train on API inputs or outputs unless you opt in.',
    'Abuse monitoring logs are normally retained for up to 30 days.', 'https://developers.openai.com/api/docs/guides/your-data'),
  'openai-siwc': terms('openai', 'Training terms for Sign in with ChatGPT are unverified.',
    'Retention for this route is unverified.', 'https://openai.com/policies/sign-in-with-chatgpt-terms', { verified: false }),
  google: googleCard,
  'google-paid': googleCard,
  xai: terms('xai', 'xAI does not train on inputs or outputs without explicit permission.',
    'API data is retained for 30 days for abuse monitoring; zero data retention is available.', 'https://docs.x.ai/developers/faq/security'),
  openrouter: terms('openrouter', 'OpenRouter routes requests to model providers. Their training and retention policies vary by endpoint.',
    'OpenRouter may retain prompts if you opt in or for safety or legal reasons. Check OpenRouter’s privacy settings and the model provider’s terms before sending.',
    'https://openrouter.ai/docs/guides/privacy/data-collection', { checked: '2026-12-26', retentionSourceUrl: 'https://openrouter.ai/privacy' }),
  'xai-oauth': terms('xai', 'Third-party subscription OAuth permission and training terms are unverified.',
    'Retention for this route is unverified.', 'https://x.ai/legal/terms-of-service', { verified: false }),
  meta: terms('meta', metaWarning,
    'Meta retains content as needed to provide the service, meet legal obligations and enforce policies. No fixed period is stated.', metaTerms),
  'meta-standard': terms('meta', metaWarning,
    'Standard Services do not train Meta models on your content. Meta may retain content for service, legal and safety purposes; no fixed period is stated.', metaTerms),
  'meta-muse-code': terms('meta', 'Muse Code defaults to Contributor training terms.',
    'No fixed retention period is stated. Muse Code credentials cannot be used outside its coding harness.',
    'https://ai.developer.meta.com/docs/muse-code/subscriptions', { verified: false }),
  local: terms('local', 'DataLabs sends requests only to the server on this computer.',
    'That local server may log them or forward them elsewhere. Check its settings.', 'https://docs.ollama.com/faq', { version: 2 }),
});

// Selecting another hosted provider must never switch the single-install app off the broker.
const singleInstall = () => process.platform === 'linux' && process.env.ARCHOS_AI_SINGLE_INSTALL === '1';
const profileBlocked = provider => provider === 'openrouter' && singleInstall() && process.env.ARCHOS_AI_SINGLE_OPENROUTER !== '1';
const supported = id => ['local', 'openai', 'openrouter'].includes(id);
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

module.exports = { WIRES, TARGETS, PROVIDER_TERMS, singleInstall, profileBlocked, pageCards, pageOptions, isProviderSelectable, isTermsDateCurrent, selectableModel };
