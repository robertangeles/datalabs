// Check main-side code (including workers) without loading Electron or executing modules.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { parse } = require('espree');
const manifest = require('../package.json');
const root = path.join(__dirname, '..');
const files = new Set(manifest.build.files);
const seen = new Set();
const string = n => n?.type === 'Literal' && typeof n.value === 'string' ? n.value
  : n?.type === 'TemplateLiteral' && !n.expressions.length ? n.quasis[0].value.cooked : null;

function scan(file, from) {
  const rel = path.relative(root, file).split(path.sep).join('/');
  assert.ok(files.has(rel), `${rel} (from ${from}) is not in package.json build.files`);
  if (seen.has(file) || !/\.[cm]?js$/.test(file)) return;
  seen.add(file);
  const resolve = createRequire(file).resolve;
  function visit(n) {
    if (!n?.type) return;
    if (n.type === 'CallExpression' && n.callee.name === 'require') {
      const spec = string(n.arguments[0]);
      if (spec && /^\.\.?($|\/)/.test(spec)) scan(resolve(spec), rel);
    }
    if (n.type === 'NewExpression' && n.callee.name === 'Worker') {
      const expr = n.arguments[0];
      if (expr?.type === 'CallExpression' && expr.callee.object?.name === 'path' && expr.callee.property?.name === 'join' && expr.arguments[0]?.name === '__dirname') {
        const parts = expr.arguments.slice(1).map(string);
        assert.ok(parts.length && parts.every(Boolean), `${rel}: use literal Worker path segments`);
        scan(path.join(path.dirname(file), ...parts), rel);
      }
    }
    if (n.type === 'CallExpression' && n.callee.name === 'offThread') {
      const script = string(n.arguments[0]);
      assert.ok(script, `${rel}: use a literal offThread script path`);
      scan(path.join(root, script), rel); // offThread resolves scripts from the app root
    }
    for (const child of Object.values(n)) {
      if (Array.isArray(child)) child.forEach(visit);
      else visit(child);
    }
  }
  visit(parse(fs.readFileSync(file, 'utf8'), { ecmaVersion: 'latest', sourceType: 'commonjs' }));
}

scan(path.join(root, manifest.main), 'package.json main');
// AI modules are packaged ahead of being wired into main, so scan each one too.
for (const file of files) if (/^ai-.*\.js$/.test(file)) scan(path.join(root, file), 'build.files');
console.log(`Main-process build.files coverage passed (${seen.size} scripts)`);