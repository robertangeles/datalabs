const assert = require('node:assert/strict');
const { test } = require('node:test');
const { WIRES } = require('../ai-providers');
const { redact } = require('../ai-redact');

// Synthetic only. Quote, backslash and URL-reserved bytes make each encoding distinct.
const fixture = 'synthetic/"\\+=value';
const forms = [fixture, JSON.stringify(fixture).slice(1, -1), encodeURIComponent(fixture), Buffer.from(fixture).toString('base64')];
const prefix = fixture.split('/')[0];

for (const [wire, { parse }] of Object.entries(WIRES)) {
  test(`${wire} only returns status, class and redacted error detail`, () => {
    for (const form of forms) {
      const detail = `Try ${prefix} later: ${form}`;
      const hidden = { _header: form, rawHeaders: ['Authorization', form], error: { message: detail, trace: form } };
      const result = parse(429, JSON.stringify(hidden), fixture);
      assert.deepEqual(result, { error: { class: 'rate', msg: `HTTP 429: Try ${prefix} later: [redacted]` } });
    }
  });
}

test('recognized auth fields mask values without the active key', () => {
  const text = 'Authorization: Basic opaque\nX-API-KEY: opaque\nx-goog-api-key=opaque\n'
    + '{"api-key":"opaque, more","label":"unrelated"}\nGot bEaReR opaque; retry.';
  assert.equal(redact(text), 'Authorization: [redacted]\nX-API-KEY: [redacted]\nx-goog-api-key=[redacted]\n'
    + '{"api-key":"[redacted]","label":"unrelated"}\nGot bEaReR [redacted]; retry.');
  assert.equal(redact(new Error('do not stringify'), fixture), '');
});

test('plain and malformed auth fields do not leave comma or semicolon suffixes', () => {
  const text = 'X-API-Key: opaque,more;still-secret\nx-goog-api-key: "unterminated, more\n'
    + '{"api-key":"unterminated, more\nkeep this next line';
  assert.equal(redact(text), 'X-API-Key: [redacted]\nx-goog-api-key: [redacted]\n'
    + '{"api-key":[redacted]\nkeep this next line');
  assert.equal(redact('x-api-key: opaque,more', 'x-api-key'), '[redacted]: [redacted]');
});

test('malformed early closing quotes and overlapping matches mask the whole credential', () => {
  const value = 'fixture"suffix';
  const malformed = `{"api-key":"${value}"}`;
  assert.equal(redact(malformed, value), '{"api-key":[redacted]');
  assert.equal(redact(malformed), '{"api-key":[redacted]');
  const overlapping = 'fixture/x-api-key:suffix';
  assert.equal(redact(`Try ${overlapping}`, overlapping), 'Try [redacted]');
});

test('full key matches are not fragmented by header token punctuation', () => {
  assert.equal(redact(`Got Bearer ${fixture}; retry.`, fixture), 'Got Bearer [redacted]; retry.');
  assert.equal(redact('redacted', 'redacted'), '[hidden]');
});

test('percent escape case and base64 alphabet and padding are interchangeable', () => {
  const { redact } = require('../ai-redact');
  const value = 'synth>>>???key';
  const bytes = Buffer.from(value + 'y');
  const forms = [encodeURIComponent(value).replace(/%[0-9A-F]{2}/g, pair => pair.toLowerCase()),
    bytes.toString('base64url'), bytes.toString('base64').replace(/=+$/, '')];
  assert.equal(redact(forms[0], value), '[redacted]');
  for (const form of forms.slice(1)) assert.equal(redact(form, value + 'y'), '[redacted]');
});

test('a successful answer redacts full credentials, not names matching the prefix', () => {
  const text = `Table ${prefix}; ${forms.join(' ')}; next table ${prefix}_inventory`;
  const body = JSON.stringify({ choices: [{ message: { content: text } }] });
  assert.deepEqual(WIRES.chat.parse(200, body, fixture), { text: `Table ${prefix}; ${forms.map(() => '[redacted]').join(' ')}; next table ${prefix}_inventory` });
});

test('error truncation never exposes the start of a credential crossing the cap', () => {
  for (const form of forms) {
    const padding = '.'.repeat(287);
    const body = JSON.stringify({ error: { message: `${padding}${form}` } });
    assert.equal(WIRES.chat.parse(429, body, fixture).error.msg, `HTTP 429: ${padding}[re`);
  }
});

test('oversized errors, non-JSON errors and object messages expose only status and local guidance', () => {
  for (const body of [JSON.stringify({ error: { message: 'hidden' }, padding: 'é'.repeat(1024) }),
    `not JSON: ${fixture}`, JSON.stringify({ error: { message: { _header: fixture } } })]) {
    assert.deepEqual(WIRES.chat.parse(500, body, fixture), { error: { class: 'server', msg: 'HTTP 500: Server error. Wait a moment and preview again.' } });
  }
});

test('a typed question: key shapes and labelled passwords are masked, ordinary modelling questions are not', () => {
  const { redactQuestion } = require('../ai-redact');
  const x = 'Synthetic0'.repeat(4), pem = kind => `-----BEGIN ${kind}PRIVATE KEY-----\n${x}`;
  for (const secret of [`sk-proj-${x}`, `sk-ant-api03-${x}`, `xai-${x}`, `AIza${x}`, `ghp_${x}`, `github_pat_${x}`, `sk_live_${x}`,
    `AKIA${'SYNTHETIC0SYNTHE'}`, `LLM|123|${x}`, `eyJ${x}.${x}.${x}`, `${pem('')}\n-----END PRIVATE KEY-----`, pem('RSA '),
    `rk_live_${x}`, `GOCSPX-${x}`, `ya29.${x}`, `hf_${x}`, `gsk_${x}`, `npm_${x}`, `whsec_${x}`, `SG.${x}.${x}`,
    `-----BEGIN PGP PRIVATE KEY BLOCK-----\n${x}\n-----END PGP PRIVATE KEY BLOCK-----`]) {
    assert.equal(redactQuestion(`Why does (${secret}`), 'Why does ([redacted]', secret.slice(0, 8));
  }
  for (const [before, value, after] of [['DB_PASSWORD=', 'pass,word;1', ' fails'], ['password: ', '"two words"', ' fails'],
    ['my password is ', 'Hunter2!', ' ok'], ['client_secret = ', 'abc', ' now'],
    ['**password:** ', 'Synthetic0abc', ' ok'], ['**password**: ', 'Synthetic0abc', ''], ["'password' => ", "'Synthetic0abc'", ' ok'], ['token := ', 'abc', ''],
    ['password is: ', 'Synthetic0abc', ' ok'], ['password:\n', 'Synthetic0abc', '\nWhy?'], ['**password:**\r\n', 'Synthetic0abc', ''],
    ['password: ', 'date!Synthetic0', ''], ['users.token = ', 'abc.Synthetic0', ''], ['use postgres://app:', 'p@ss/w', '@db/shop'],
    ["CREATE ROLE app PASSWORD ", "'it''s0'", '; fails'], ['ALTER USER app IDENTIFIED BY ', '"Fake0pw1"', ' fails'],
    ['identified by password ', "'Fake0pw1'", ' fails'],
    ["config['password'] = ", "'x'", ' fails'], ["$c['secret'] => ", '"x"', ' ok'], ['process.env["API_KEY"]=', '"x"', ''],
    ["a[b[ 'token' ]] = ", "'x'", ' ok'], ['WHERE [password] = ', "'x'", ' ok'], ['password=>>', 'x', ' ok'], ['password=>=', 'x', ''],
    ['password = ', '"a.key"', ' ok'], ['token: ', '`a.key`', ' ok'], ['secret = ', "'a.key'", '']]) {
    assert.equal(redactQuestion(before + value + after), `${before}[redacted]${after}`);
  }
  for (const text of ['Which table has the password column?', 'Add password: varchar(255) and token = varchar2(64).', 'Password is nullable. Why?',
    'Are rows identified by customer_id?', 'What sets npm_package_config_registry_url?',
    'Why is FactSales.account_key = DimAccount.account_key slow?', 'WHERE users.token = sessions.token', 'ON (a.token = "s"."token") JOIN b ON b.account_key == d.id;',
    'ON [a].[token] = [s].[token]', "row['token'] = s.token;", '[token]: varchar(64)', 'Why is `a.token = s.token` slow?', 'Why is "a.token = s.token" slow?',
    'account_key: smallint', 'token: timestamp', 'token: boolean, x', 'token: jsonb', 'secret_key: decimal(10,2)', 'token => text[]', '**token:** varchar(64)',
    'Set token = NULL when the user logs out?', 'token: NOT NULL', 'Tables with a token:\nsessions', 'Add a token:\nvarchar2(64)',
    'Is sk_customer_dimension_key the surrogate key?', 'Compare risk-assessment-summary-table with Größe — 表', 'See https://example.com:8080/docs']) {
    assert.equal(redactQuestion(text), text);
  }
  const started = Date.now();
  for (const part of ['://a:', 'password=\\"', '-eyJaaaaaaaaaa', 'sk-', '-----BEGIN ', 'token ', "password '", 'identified by ', ' ', 'password:\n', '1', 'token=a.', 'a.', '*', ']', '=>', 'token]', '"a".']) for (const lead of ['', 'password:\n', 'token=', 'token']) redactQuestion(`${lead}${part.repeat(40_000)} x`);
  assert.ok(Date.now() - started < 5000, 'hostile input stays fast');
});

test('a redaction error withholds the whole reply', t => {
  const key = 'synthetic-fail-closed-key';
  const { WIRES } = require('../ai-providers');
  t.mock.method(RegExp, 'escape', () => { throw new Error(key); });
  for (const [status, body] of [[200, { content: [{ type: 'text', text: key }] }], [401, { error: { message: key } }]]) {
    assert.deepEqual(WIRES.anthropic.parse(status, JSON.stringify(body), key),
      { error: { class: 'server', msg: 'Provider reply withheld' } });
  }
});
