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
const pageScripts = [...new Set(Object.values(scriptsOf).flat())];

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

module.exports = [
  { ignores: ['node_modules/', 'dist/', 'test/golden/'] },
  { files: ['**/*.js'], languageOptions: { ecmaVersion: ECMA }, rules },
  { files: ['**/*.js'], ignores: pageScripts, languageOptions: { sourceType: 'commonjs', globals: { ...globals.node } } },
  // Page scripts run sandboxed without Node; under Node in the tests they reach it only behind typeof module / typeof require checks.
  // A top-level name in a page script is a global other scripts (and the tests) may use, so only local names count as unused.
  ...pageScripts.map(f => ({ files: [f], languageOptions: { sourceType: 'script', globals: { ...globals.browser, api: 'readonly', module: 'readonly', require: 'readonly', ...othersOf(f) } },
    rules: { 'no-unused-vars': [...rules['no-unused-vars'].slice(0, 1), { ...rules['no-unused-vars'][1], vars: 'local' }] } })),
  { files: ['preload.js'], languageOptions: { globals: { ...globals.browser } } },
  // page.evaluate callbacks run in the page, so tests may name its globals (and the preload's api).
  { files: ['test/**/*.js'], languageOptions: { globals: { ...globals.browser, ...pageGlobals } } },
];
