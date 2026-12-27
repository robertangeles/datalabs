// Lint config. The page scripts (the <script> tags of index.html and automation-host.html) share one global scope, so each one
// is told the top-level names the others declare: an undefined name is then a real slip, not a name from another file.
const fs = require('fs');
const path = require('path');
const espree = require('espree');
const js = require('@eslint/js');
const globals = require('globals');

const ECMA = 2024;
const PAGES = ['index.html', 'automation-host.html'];
const scriptsOf = Object.fromEntries(PAGES.map(p => [p, [...fs.readFileSync(path.join(__dirname, p), 'utf8').matchAll(/<script src="([^"]+)"/g)].map(m => m[1])]));
// ai-main.js injects these three in a preview launch; no <script> tag names them.
const pageScripts = [...new Set([...Object.values(scriptsOf).flat(), 'ai-first-run.js', 'ai-help.js', 'ai-ui.js', 'ai-guide.js', 'ai-review-dialog.js', 'ai-chat.js', 'model-review.js'])];

// Top-level declarations of a script, plus window.X = ... assignments (read elsewhere as a bare X). A const is read-only to
// the other scripts; let, var, function and window.X can be assigned from them.
const declared = file => {
  const ast = espree.parse(fs.readFileSync(path.join(__dirname, file), 'utf8'), { ecmaVersion: ECMA, sourceType: 'script' });
  const names = new Map();
  const visit = n => {
    if (!n || typeof n.type !== 'string') return;
    if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression' && !n.left.computed && n.left.object.type === 'Identifier' && n.left.object.name === 'window') names.set(n.left.property.name, 'writable');
    for (const k in n) if (k !== 'parent') { const v = n[k]; if (Array.isArray(v)) v.forEach(visit); else if (v && typeof v.type === 'string') visit(v); }
  };
  for (const s of ast.body) {
    if (s.type === 'FunctionDeclaration') names.set(s.id.name, 'writable');
    else if (s.type === 'ClassDeclaration') names.set(s.id.name, 'readonly');
    else if (s.type === 'VariableDeclaration') for (const d of s.declarations) collectPattern(d.id, names, s.kind === 'const' ? 'readonly' : 'writable');
    visit(s);
  }
  return names;
};
const collectPattern = (p, out, access) => {
  if (p.type === 'Identifier') out.set(p.name, access);
  else if (p.type === 'ObjectPattern') for (const q of p.properties) collectPattern(q.type === 'RestElement' ? q.argument : q.value, out, access);
  else if (p.type === 'ArrayPattern') for (const q of p.elements) if (q) collectPattern(q.type === 'RestElement' ? q.argument : q, out, access);
  else if (p.type === 'AssignmentPattern') collectPattern(p.left, out, access);
};
const own = Object.fromEntries(pageScripts.map(f => [f, declared(f)]));
const shared = new Map(Object.values(own).flatMap(m => [...m]));
const pageGlobals = { ...Object.fromEntries(shared), api: 'readonly' };
// A script loaded by both pages may only use a name every page that loads it declares (the automation host loads fewer).
const othersOf = f => {
  const sets = PAGES.filter(p => scriptsOf[p].includes(f)).map(p => new Set(scriptsOf[p].flatMap(g => [...own[g].keys()])));
  return Object.fromEntries([...shared].filter(([n]) => !own[f].has(n) && sets.every(s => s.has(n))));
};

const rules = {
  ...js.configs.recommended.rules,
  'no-unused-vars': ['error', { args: 'after-used', caughtErrors: 'none', ignoreRestSiblings: true }],
  'no-empty': ['error', { allowEmptyCatch: true }],
  // Deliberate here: the sanitizers match control characters, regexes spell out runs of spaces, and a rethrown error carries
  // its own message (the cause is logged where it is caught).
  'no-control-regex': 'off',
  'no-regex-spaces': 'off',
  'preserve-caught-error': 'off',
};

// K-NET-6: AI modules route network traffic through ai-transport.js.
const egressMessage = 'Route network traffic through ai-transport.js.';
// child_process can run curl; module hands out createRequire.
const nodeEgress = ['net', 'tls', 'http', 'https', 'http2', 'dgram', 'dns', 'dns/promises', 'child_process', 'module', 'undici', 'ws']
  .flatMap(name => [name, `node:${name}`]);
const electronEgress = ['electron', 'electron/main', 'electron/renderer', 'electron/common'];
const moduleLoader = "CallExpression:matches([callee.name='require'], [callee.object.name='module'][callee.property.name='require'], [callee.object.name='process'][callee.property.name='getBuiltinModule'])";
const moduleSpecifier = (field, name) => `:matches([${field}.value='${name}'], [${field}.quasis.length=1][${field}.quasis.0.value.cooked='${name}'])`;
const dynamicImport = name => `ImportExpression${moduleSpecifier('source', name)}`;
const loadModule = name => `${moduleLoader}${moduleSpecifier('arguments.0', name)}`;
const egressSyntax = selector => ({ selector, message: egressMessage });
// shortcut: lint matches names written out, so a computed name (s['fe' + 'tch']), Reflect.get, eval or an aliased
// process.getBuiltinModule or globalThis pass, and so does a package not listed above; review catches those.
const aiEgressRules = {
  'no-restricted-globals': ['error', {
    globals: ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'].map(name => ({ name, message: egressMessage })),
    checkGlobalObject: true,
    globalObjects: ['global'],
  }],
  'no-restricted-imports': ['error', { paths: [
    ...nodeEgress.map(name => ({ name, message: egressMessage })),
    ...electronEgress.map(name => ({ name, importNames: ['net', 'default'], message: egressMessage })),
  ] }],
  'no-restricted-syntax': ['error',
    ...nodeEgress.flatMap(name => [loadModule(name), dynamicImport(name)]).map(egressSyntax),
    ...electronEgress.flatMap(name => {
      const load = loadModule(name);
      // Electron IPC is allowed. Require explicit, static member selection rather than a namespace that contains net.
      return [dynamicImport(name),
        `${load}:not(VariableDeclarator[id.type='ObjectPattern'] > .init, MemberExpression > .object)`,
        `VariableDeclarator:has(> ${load}.init) > ObjectPattern > :matches(RestElement, Property[computed=true], Property[key.name='net'], Property[key.value='net'])`,
        `MemberExpression:has(> ${load}.object):matches([computed=true], [property.name='net'])`];
    }).map(egressSyntax),
    egressSyntax("MemberExpression[object.name='net']:matches([property.name='request'], [property.value='request'])"),
    // Electron session.fetch and window loadURL, called or destructured.
    ...['MemberExpression:matches([property.name=/^(fetch|loadURL)$/], [property.value=/^(fetch|loadURL)$/])',
      'ObjectPattern > Property:matches([key.name=/^(fetch|loadURL)$/], [key.value=/^(fetch|loadURL)$/])',
      // require may only be called, type-checked or asked for .main: an alias would dodge the module checks above.
      "Identifier[name='require']:not(CallExpression > .callee, UnaryExpression[operator='typeof'] > .argument, MemberExpression[property.name='main'] > .object, MemberExpression > .property)",
      "MemberExpression[property.name='require']:not(CallExpression > .callee)"].map(egressSyntax),
  ],
};

// K-NET-6 for the MCP socket files: the same rules, but `net` may be loaded for one use, the private Unix socket at `file`.
const unixCall = "CallExpression[arguments.length=1][arguments.0.type='ObjectExpression']";
const netUse = `:matches(CallExpression[callee.property.name='createServer'], ${unixCall}[callee.property.name='createConnection'])`;
const mcpEgressRules = { ...aiEgressRules, 'no-restricted-syntax': [
  ...aiEgressRules['no-restricted-syntax'].filter(r => r.selector !== loadModule('node:net')),
  ...[`${loadModule('node:net')}:not(VariableDeclarator[id.name='net'] > .init)`,
    `Identifier[name='net']:not(VariableDeclarator > .id, ${netUse} > MemberExpression[computed=false].callee > .object)`,
    `MemberExpression:matches([property.name=/^(listen|connect)$/], [property.value=/^(listen|connect)$/]):not(${unixCall} > [computed=false].callee)`,
    "CallExpression[callee.property.name=/^(listen|createConnection)$/] > ObjectExpression > :not(Property[computed=false]:matches([key.name='path'][value.name='file'], [key.name='backlog']))",
    'ObjectPattern > Property[key.name=/^(listen|connect)$/]'].map(egressSyntax),
] };

// The single-install host broker is a Unix listener (the MCP rules) that runs the fixed /usr/bin/secret-tool, so it alone may load
// child_process. It has no other network code: hosted sends reuse ai-transport's send.
const notChild = r => !/child_process/.test(r.selector || r.name);
const brokerEgressRules = { ...mcpEgressRules,
  'no-restricted-imports': ['error', { paths: aiEgressRules['no-restricted-imports'][1].paths.filter(notChild) }],
  'no-restricted-syntax': mcpEgressRules['no-restricted-syntax'].filter(notChild) };

// K-UI-1: AI page scripts show text only (model replies are untrusted), so nothing there turns a string into HTML.
// shortcut: lint sees names written out, so setAttribute('srcdoc') or a computed props key pass; review catches those.
const textOnlyMessage = 'AI screens are text-only: use textContent or createElement.';
const aiTextOnlyRules = {
  'no-restricted-properties': ['error', ...[
    ...['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'srcdoc', 'setHTMLUnsafe', 'parseHTMLUnsafe', 'createContextualFragment', 'parseFromString']
      .map(property => ({ property })),
    ...['write', 'writeln'].map(property => ({ object: 'document', property })),
  ].map(r => ({ ...r, message: textOnlyMessage }))],
  // AI page scripts are ai-*.js, so this list replaces their egress one and has to repeat it.
  'no-restricted-syntax': [...aiEgressRules['no-restricted-syntax'], ...[
    // window.document.write and friends.
    'MemberExpression[object.property.name="document"][property.name=/^write(ln)?$/]',
    // el() and node() Object.assign their props onto the element.
    'ObjectExpression > Property:matches([key.name=/^(innerHTML|outerHTML|srcdoc)$/], [key.value=/^(innerHTML|outerHTML|srcdoc)$/])',
  ].map(selector => ({ selector, message: textOnlyMessage }))],
};

module.exports = [
  { ignores: ['node_modules/', 'dist/', 'test/golden/'] },
  { files: ['**/*.js'], languageOptions: { ecmaVersion: ECMA }, rules },
  { files: ['**/*.js'], ignores: pageScripts, languageOptions: { sourceType: 'commonjs', globals: { ...globals.node } } },
  // Page scripts run sandboxed without Node; under Node in the tests they reach it only behind typeof module / typeof require checks.
  // A top-level name in a page script is a global other scripts (and the tests) may use, so only local names count as unused.
  ...pageScripts.map(f => ({ files: [f], languageOptions: { sourceType: 'script', globals: { ...globals.browser, api: 'readonly', module: 'readonly', require: 'readonly', ...othersOf(f) } },
    rules: { 'no-unused-vars': [...rules['no-unused-vars'].slice(0, 1), { ...rules['no-unused-vars'][1], vars: 'local' }] } })),
  { files: ['preload.js'], languageOptions: { globals: { ...globals.browser } } },
  { files: ['ai-*.js'], ignores: ['ai-transport.js', 'ai-install-broker.js'], rules: aiEgressRules },
  { files: ['ai-install-broker.js'], linterOptions: { noInlineConfig: true }, rules: brokerEgressRules },
  { files: ['mcp-server.js', 'mcp-tools.js', 'datalabs-mcp.js'], linterOptions: { noInlineConfig: true }, rules: mcpEgressRules },
  { files: pageScripts.filter(f => f.startsWith('ai-')), rules: aiTextOnlyRules },
  // page.evaluate callbacks run in the page, so tests may name its globals (and the preload's api).
  { files: ['test/**/*.js'], languageOptions: { globals: { ...globals.browser, ...pageGlobals } } },
];
