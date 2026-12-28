const { INSTRUCTIONS, checkRequestBody } = require('../ai-payload');
const assert = require('node:assert/strict');
const test = require('node:test');

const providers = require('../ai-providers.js');
const wire = name => providers.WIRES[name];

test('K-NET-1: each hosted provider has one immutable host and a fixed wire, path and auth', () => {
  const { TARGETS } = providers;
  assert.ok(TARGETS && Object.isFrozen(TARGETS));
  const { local, ...hosted } = TARGETS;
  assert.deepEqual(Object.fromEntries(Object.entries(hosted).map(([id, row]) => {
    assert.ok(Object.isFrozen(row));
    assert.equal(row.port, 443);
    return [id, [row.host, row.wire, row.path, row.auth]];
  })), {
    anthropic: ['api.anthropic.com', 'anthropic', '/v1/messages', 'bearer'],
    openai: ['api.openai.com', 'openai', '/v1/chat/completions', 'bearer'],
    google: ['generativelanguage.googleapis.com', 'gemini', '/v1beta/models/{model}:generateContent', 'x-goog-api-key'],
    xai: ['api.x.ai', 'chat', '/v1/chat/completions', 'bearer'],
    openrouter: ['openrouter.ai', 'openrouter', '/api/v1/chat/completions', 'bearer'],
    meta: ['api.meta.ai', 'chat', '/v1/chat/completions', 'bearer'],
  });
  assert.ok(Object.isFrozen(local));
  assert.equal(local.enabled, true);
  assert.equal(local.host, undefined);
  assert.equal(local.port, undefined);
  assert.equal(local.wire, 'local');
});

test('T-24: Google and Meta card text starts with the training warning regardless of tier', () => {
  const { PROVIDER_TERMS } = providers;
  assert.ok(PROVIDER_TERMS);
  for (const route of ['google', 'google-paid']) {
    assert.match(PROVIDER_TERMS[route].text.split('\n')[0], /^Warning: Google .*unpaid.*improve/i);
  }
  for (const route of ['meta', 'meta-standard']) {
    assert.match(PROVIDER_TERMS[route].text.split('\n')[0], /^Warning: Meta .*train.*Contributor.*Discounted/i);
  }
});

test('F10: Google cards name every use that still trains, and the project-log opt-out, with the source', () => {
  for (const route of ['google', 'google-paid']) {
    const row = providers.PROVIDER_TERMS[route];
    assert.match(row.text.split('\n')[0], /Contributor Tier.*datasets you share.*train/);
    assert.match(row.text, /asks Google to keep no project log of its requests/);
    assert.equal(row.logsSourceUrl, 'https://ai.google.dev/gemini-api/docs/logs-policy');
    assert.ok(row.version >= 4, 'users who accepted version 3 must accept the new wording');
  }
});

test('DR-20/DR-26: card data carries dated sources, and local copy discloses server logging', () => {
  const { PROVIDER_TERMS } = providers;
  assert.ok(PROVIDER_TERMS && Object.isFrozen(PROVIDER_TERMS));
  for (const [route, row] of Object.entries(PROVIDER_TERMS)) {
    assert.ok(Object.isFrozen(row), route);
    assert.match(row.checked, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(new URL(row.sourceUrl).protocol, 'https:');
    assert.equal(typeof row.verified, 'boolean');
    assert.match(row.text, /\n\S/);
  }
  assert.match(PROVIDER_TERMS.local.text, /server on this computer\b.*\n.*server.*log.*forward/i);
});

test('T-25: only verified routes bound to an enabled target can be selected', () => {
  const { PROVIDER_TERMS, isProviderSelectable } = providers;
  assert.equal(typeof isProviderSelectable, 'function');
  for (const [provider, route] of [['openai', 'openai-siwc'], ['xai', 'xai-oauth'], ['meta', 'meta-muse-code']]) {
    assert.equal(PROVIDER_TERMS[route].verified, false);
    assert.equal(isProviderSelectable(provider, route), false);
    assert.equal(isProviderSelectable(route), false);
  }
  for (const provider of ['anthropic', 'openai', 'google', 'xai', 'local']) assert.equal(isProviderSelectable(provider), true);
  // Meta stays off until its destination is verified: the transport refuses every send.
  for (const route of ['meta', 'meta-standard']) assert.equal(isProviderSelectable('meta', route), false);
  assert.equal(isProviderSelectable('google', 'google-paid'), true);
  for (const [provider, route] of [['local', 'openai'], ['openai', 'local'], ['toString'], ['__proto__'], [null], [undefined], [['openai']],
    ['openai', 'constructor'], ['openai', 'missing'], ['openai', ['openai']], ['openai', 'xai']]) {
    assert.equal(isProviderSelectable(provider, route), false);
  }
});

test('T-23: terms expire after 90 UTC calendar days', () => {
  const { isTermsDateCurrent } = providers;
  assert.equal(typeof isTermsDateCurrent, 'function');
  const now = Date.parse('2026-12-21T23:59:59.999Z');
  assert.equal(isTermsDateCurrent('2026-09-23', now), true); // 89 days
  assert.equal(isTermsDateCurrent('2026-09-22', now), true); // 90 days
  assert.equal(isTermsDateCurrent('2026-09-21', now), false); // 91 days
  for (const checked of ['2026-12-22', '2026-11-31', '2026-9-23', '2026-09-23\n', '', null]) {
    assert.equal(isTermsDateCurrent(checked, now), false);
  }
  assert.equal(isTermsDateCurrent('2026-12-21', NaN), false);
});

const payload = 'New question\n{"tools":["catalog text"]}';
const history = [{ question: 'Earlier?', answerText: 'Earlier answer.', tools: { web_search: true } }];
const BRIEF = JSON.stringify(INSTRUCTIONS.ask).slice(1, -1);
const headers = { 'content-type': 'application/json' };
const golden = {
  anthropic: ['/v1/messages', { ...headers, 'anthropic-version': '2026-10-21' }, String.raw`{"model":"model:1.0-test_v2","max_tokens":4096,"stream":false,"system":"${BRIEF}","messages":[{"role":"user","content":"Earlier?"},{"role":"assistant","content":"Earlier answer."},{"role":"user","content":"New question\n{\"tools\":[\"catalog text\"]}"}]}`],
  chat: ['/v1/chat/completions', headers, String.raw`{"model":"model:1.0-test_v2","stream":false,"messages":[{"role":"system","content":"${BRIEF}"},{"role":"user","content":"Earlier?"},{"role":"assistant","content":"Earlier answer."},{"role":"user","content":"New question\n{\"tools\":[\"catalog text\"]}"}]}`],
  gemini: ['/v1beta/models/model%3A1.0-test_v2:generateContent', headers, String.raw`{"systemInstruction":{"parts":[{"text":"${BRIEF}"}]},"contents":[{"role":"user","parts":[{"text":"Earlier?"}]},{"role":"model","parts":[{"text":"Earlier answer."}]},{"role":"user","parts":[{"text":"New question\n{\"tools\":[\"catalog text\"]}"}]}],"store":false}`],
};

function assertNoToolKeys(value) {
  if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) {
    assert.doesNotMatch(key, /tools|functions|function_?call|tool_?(choice|calls)|web_?search|code_?execution|grounding|google_?search/i);
    assertNoToolKeys(child);
  }
}

test('OpenAI JSON mode is edit-only on GPT-4.1 mini and scans all non-fixed text', () => {
  const request = wire('openai').request, plain = wire('chat').request;
  for (const mode of ['ask', 'propose']) assert.deepEqual(request(payload, history, 'gpt-4o', mode), plain(payload, history, 'gpt-4o', mode));
  for (const model of ['gpt-4.1-mini', 'gpt-4.1-mini-2025-04-14']) {
    assert.deepEqual(request(payload, history, model, 'ask'), plain(payload, history, model, 'ask'));
    const { body, proposalEnvelope } = request(payload, history, model, 'propose'), data = JSON.parse(body);
    assert.equal(proposalEnvelope, true);
    assert.deepEqual(data.response_format, { type: 'json_object' });
    assert.match(data.messages[0].content, /JSON object whose sole field is "operations"/);
    assert.match(data.messages[0].content, /return only \{"operations":\[\{"clarify":/);
    assert.deepEqual(data.messages.slice(1), JSON.parse(plain(payload, history, model, 'propose').body).messages.slice(1));
    assertNoToolKeys(data);
    const denied = new Set(['operations', 'json_object']);
    assert.equal(checkRequestBody(body, denied).payload, body);
    data.messages[2].content = 'Earlier answer names operations.';
    assert.throws(() => checkRequestBody(JSON.stringify(data), denied), { code: 'EXCLUDED_NAME' });
    data.messages[2].content = 'Earlier answer.';
    data.response_format.extra = 'operations';
    assert.throws(() => checkRequestBody(JSON.stringify(data), denied), { code: 'EXCLUDED_NAME' });
  }
});

for (const [name, [path, headers, body]] of Object.entries(golden)) {
  const request = (...args) => wire(name).request(...args);
  test(`${name} golden request bytes and headers`, () => {
    assert.deepEqual(request(payload, history, 'model:1.0-test_v2', 'ask'), { path, headers, body });
  });
  test(`${name} request never emits tool keys in either mode`, () => {
    for (const mode of ['ask', 'propose']) assertNoToolKeys(JSON.parse(request(payload, history, 'model', mode).body));
  });
  test(`${name} propose mode changes only the fixed instruction`, () => {
    const ask = request(payload, [], 'model', 'ask');
    assert.deepEqual(request(payload, [], 'model', 'propose'), { ...ask, body: ask.body.replace(BRIEF, () => JSON.stringify(INSTRUCTIONS.propose).slice(1, -1)) });
    assert.throws(() => request(payload, [], 'model', 'tool'), /mode/i);
  });
  test(`${name} rejects invalid model names before constructing a request`, () => {
    for (const model of ['../', '%2F', '%2e%2e', 'a/b', 'a..b', 'a'.repeat(101), 'a\n', 'a\r', 'a\u0000b', 'a\u2028', '', 123]) {
      assert.throws(() => request(payload, [], model, 'ask'), /model name/i, JSON.stringify(model));
    }
    for (const model of ['a', 'A'.repeat(100)]) assert.doesNotThrow(() => request(payload, [], model, 'ask'));
  });
  test(`${name} requires text rather than serializing arbitrary embedded objects`, () => {
    assert.throws(() => request({ tools: [] }, [], 'model', 'ask'), TypeError);
    assert.throws(() => request(payload, [{ question: { tools: [] }, answerText: 'answer' }], 'model', 'ask'), TypeError);
    assert.throws(() => request(payload, [{ question: 'question', answerText: { code_execution: true } }], 'model', 'ask'), TypeError);
  });
}

const replies = {
  anthropic: {
    answer: { content: [{ type: 'thinking', text: 'hidden' }, { type: 'text', text: 'First\n' }, { type: 'text', text: 'Second' }] },
    empty: { content: [{ type: 'tool_use', text: 'not an answer' }, { type: 'text', text: '  ' }] },
    refusal: { stop_reason: 'refusal', content: [{ type: 'text', text: 'I cannot help.' }] },
    blocked: { stop_reason: 'refusal', content: [] },
  },
  chat: {
    answer: { choices: [{ message: { content: 'First\nSecond' } }, { message: { content: 'ignored' } }] },
    empty: { choices: [{ message: { content: null, tool_calls: [{ text: 'not an answer' }] } }] },
    refusal: { choices: [{ message: { refusal: 'I cannot help.', content: 'ignored' } }] },
    blocked: { choices: [{ finish_reason: 'content_filter', message: { content: 'do not show partial text' } }] },
  },
  gemini: {
    answer: { candidates: [{ content: { parts: [{ thought: true, text: 'hidden' }, { text: 'First\n' }, { text: 'Second' }] } }] },
    empty: { candidates: [{ content: { parts: [{ thought: true, text: 'hidden' }, { text: 123 }, null] } }] },
    blocked: { promptFeedback: { blockReason: 'SAFETY' } },
  },
};

for (const [name, { answer, empty, refusal, blocked }] of Object.entries(replies)) {
  const parse = (status, data) => wire(name).parse(status, JSON.stringify(data));
  test(`${name} extracts visible answer text only`, () => assert.deepEqual(parse(200, answer), { text: 'First\nSecond' }));
  test(`${name} recognizes missing or empty text`, () => {
    for (const data of [empty, {}, null]) assert.equal(parse(200, data).error.class, 'empty');
    assert.equal(wire(name).parse(204, '').error.class, 'empty');
  });
  test(`${name} handles refusals without returning blocked content`, () => {
    if (refusal) assert.deepEqual(parse(200, refusal), { text: 'I cannot help.' });
    assert.equal(parse(200, blocked).error.class, 'refused');
    if (name === 'gemini') assert.equal(parse(200, { candidates: [{ ...answer.candidates[0], finishReason: 'SAFETY' }] }).error.class, 'refused');
  });
  test(`${name} classifies HTTP and malformed responses without reflecting raw bodies`, () => {
    for (const status of [500, 502, 503, 504]) {
      const msg = `HTTP ${status}: Server error. Wait a moment and send it again.`;
      assert.deepEqual(wire(name).parse(status, '<html>raw body</html>'), { error: { class: 'server', msg } });
      assert.deepEqual(parse(status, answer), { error: { class: 'server', msg } });
    }
    for (const [status, kind] of [[302, 'redirect'], [400, 'server'], [401, 'auth'], [403, 'auth'], [413, 'toolarge'], [429, 'rate'], [501, 'server']]) {
      const msg = status === 401 ? 'HTTP 401: the provider refused the API key. Check the key in AI Assistant setup.' : `HTTP ${status}`;
      assert.deepEqual(wire(name).parse(status, '<html>raw body</html>'), { error: { class: kind, msg } });
      assert.equal(parse(status, answer).error.class, kind);
    }
    assert.equal(wire(name).parse(200, '<html>raw body</html>').error.class, 'server');
    assert.deepEqual(parse(429, { error: { message: 'Try later', other: 'do not include' } }), { error: { class: 'rate', msg: 'HTTP 429: Try later' } });
    assert.equal(parse(500, { error: { message: 'x'.repeat(500) } }).error.msg.length, 300);
  });
}

test('a refused key is said in our words, for every shape a provider answers with', () => {
  const refused = status => ({ error: { class: 'auth', msg: `HTTP ${status}: the provider refused the API key. Check the key in AI Assistant setup.` } });
  const parse = (status, data) => wire('chat').parse(status, JSON.stringify(data), 'sk-synthetic-dummy-WXYZ');
  // xAI: 400 with a plain string. Google: 400 with a message. OpenAI: 401 quoting the key partly masked.
  assert.deepEqual(parse(400, { code: 'invalid', error: 'Incorrect API key provided: sk***YZ.' }), refused(400));
  assert.deepEqual(parse(400, { error: { message: 'API key not valid. Please pass a valid API key.' } }), refused(400));
  assert.deepEqual(parse(401, { error: { message: 'Incorrect API key provided: sk-synth********WXYZ.' } }), refused(401));
});

test('an error never shows part of a key', () => {
  const parse = message => wire('chat').parse(429, JSON.stringify({ error: { message } }), 'sk-synthetic-dummy-WXYZ').error.msg;
  for (const message of ['Limit for sk-syn****', 'Limit for sk-s...YZ', 'Limit for the credential ending WXYZ']) assert.equal(parse(message), 'HTTP 429');
  assert.equal(parse('Try later.'), 'HTTP 429: Try later.');
});
