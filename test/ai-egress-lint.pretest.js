const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { ESLint } = require('eslint');

const cwd = path.join(__dirname, '..');
// Define browser-only names in the fixture so the transport exemption is tested independently of no-undef.
const globals = { XMLHttpRequest: 'readonly', EventSource: 'readonly' };
const eslint = new ESLint({ cwd, overrideConfig: { languageOptions: { globals } } });
const moduleLint = new ESLint({ cwd, overrideConfig: { languageOptions: { globals, sourceType: 'module' } } });

const egress = [
  ...["fetch('x');", "new XMLHttpRequest();", "new WebSocket('x');", "new EventSource('x');",
    "globalThis.fetch('x');", "global['fetch']('x');"].map(source => [source, 'no-restricted-globals']),
  ...['net', 'tls', 'http', 'https', 'http2', 'dgram', 'dns', 'dns/promises', 'child_process', 'module', 'undici', 'ws'].flatMap(name =>
    [name, `node:${name}`].flatMap(specifier => [
      [`require('${specifier}');`, 'no-restricted-syntax'],
      [`import('${specifier}');`, 'no-restricted-syntax'],
      [`import '${specifier}';`, 'no-restricted-imports'],
    ])),
  ["require('http').get('http://x');", 'no-restricted-syntax'],
  ['require(`node:dns/promises`);', 'no-restricted-syntax'],
  ["module.require('node:http');", 'no-restricted-syntax'],
  ["process.getBuiltinModule('http');", 'no-restricted-syntax'],
  ...[
    "require('electron').net.request('x');",
    "require('electron/main')['net'].request('x');",
    "const { net: transport, ipcMain } = require('electron'); void ipcMain; transport.request('x');",
    "const { ipcMain, ...electron } = require('electron'); void ipcMain; electron.net.request('x');",
    "const electron = require('electron'); electron.net.request('x');",
    "import('electron');",
    "const net = {}; net.request('x');",
  ].map(source => [source, 'no-restricted-syntax']),
  ...[
    "const s = {}; s.defaultSession.fetch('x');",
    "const s = {}; s['fetch']('x');",
    "const s = {}; const { fetch: get } = s; void get;",
    "const w = {}; w.loadURL('x');",
    "const load = require; load('http');",
    "require.call(null, 'http');",
    "const load = module.require; void load;",
  ].map(source => [source, 'no-restricted-syntax']),
  ["import { net as transport } from 'electron'; transport.request('x');", 'no-restricted-imports'],
  ["import * as electron from 'electron'; electron.net.request('x');", 'no-restricted-imports'],
  ["import electron from 'electron'; electron.net.request('x');", 'no-restricted-imports'],
];

async function errors(source, filePath, linter = eslint) {
  const [result] = await linter.lintText(source, { filePath });
  return result.messages.filter(message => message.severity === 2).map(message => message.ruleId);
}

test('K-NET-6: AI files reject each forbidden egress form', async () => {
  for (const [source, rule] of egress) {
    const linter = rule === 'no-restricted-imports' ? moduleLint : eslint;
    assert.ok((await errors(source, 'ai-lint-fixture.js', linter)).includes(rule), source);
  }
});

test('K-NET-6: the transport is exempt from all egress restrictions', async () => {
  for (const [source, rule] of egress) {
    const linter = rule === 'no-restricted-imports' ? moduleLint : eslint;
    assert.deepEqual(await errors(source, 'ai-transport.js', linter), [], source);
  }
});

test('K-NET-6: non-network imports and Electron IPC stay legal in AI files', async () => {
  const source = `
    require('node:path');
    require('./ai-transport');
    void (typeof require === 'function' && require.main === module);
    const { ipcMain } = require('electron');
    void ipcMain;
    void require('electron/main').ipcMain;
  `;
  assert.deepEqual(await errors(source, 'ai-lint-fixture.js'), []);
  assert.deepEqual(await errors("import { ipcMain } from 'electron'; void ipcMain;", 'ai-lint-fixture.js', moduleLint), []);
  assert.deepEqual(await errors("require('http').get('http://x');", 'non-ai-lint-fixture.js'), []);
});

test('K-NET-6: the MCP socket files may use only the private Unix socket', async () => {
  const setup = "const net = require('node:net'), file = 'x', s = net.createServer(() => {}); s.listen({ path: file, backlog: 8 }); net.createConnection({ path: file });";
  const bad = ['net.createConnection(80);', 'net.createConnection({ port: 80 });', 'net.createConnection({ path: file, port: 80 });', 'net.createConnection({ ...s });',
    "net.createConnection({ ['path']: file });", "net['createConnection']({ path: file });", 'net.connect({ path: file });', 'new net.Socket();', 'const other = net; void other;',
    'const { createConnection } = net; void createConnection;', 's.listen(0);', 's.listen();', 's.listen({ port: 0 });', 's.listen({ path: file }, 0);', "s['listen'](0);",
    's.listen.call(s, 0);', 'const { listen } = s; void listen;', "require('node:net').connect(80);", "/* eslint-disable */ fetch('x');"];
  for (const file of ['mcp-server.js', 'datalabs-mcp.js']) {
    assert.deepEqual(await errors(setup, file), []);
    for (const source of bad) assert.ok((await errors(setup + source, file)).some(rule => rule.startsWith('no-restricted-')), `${file}: ${source}`);
    for (const [source, rule] of egress) if (rule !== 'no-restricted-imports') assert.ok((await errors(source, file)).includes(rule), `${file}: ${source}`);
  }
});

test('K-UI-1: AI page scripts refuse window.document.write and HTML in el()/node() props', async () => {
  for (const source of ["window.document.write('x');", "window.document.writeln('x');", "el('div', { innerHTML: 'x' });",
    "node('p', '', { 'outerHTML': 'x' });", "el('iframe', { srcdoc: 'x' });"]) {
    assert.ok((await errors(source, 'ai-ui.js')).includes('no-restricted-syntax'), source);
  }
  // The text-only block must not drop the egress selectors.
  assert.ok((await errors("require('http');", 'ai-ui.js')).includes('no-restricted-syntax'));
});
