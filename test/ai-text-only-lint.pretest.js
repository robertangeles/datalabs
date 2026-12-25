const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { ESLint } = require('eslint');

const cwd = path.join(__dirname, '..');
const eslint = new ESLint({ cwd });
const aiPages = ['ai-chat.js', 'ai-first-run.js', 'ai-guide.js', 'ai-help.js', 'ai-ui.js'];
const hits = async (source, filePath) => (await eslint.lintText(source, { filePath }))[0].messages
  .filter(m => m.ruleId === 'no-restricted-properties').length;

const writes = [
  "document.body.innerHTML = 'x';", "document.body['innerHTML'] += 'x';", "document.body.outerHTML = 'x';",
  "document.body.insertAdjacentHTML('beforeend', 'x');", "document.createElement('iframe').srcdoc = 'x';",
  "document.body.setHTMLUnsafe('x');", "Document.parseHTMLUnsafe('x');", "document.createRange().createContextualFragment('x');",
  "new DOMParser().parseFromString('x', 'text/html');", "document.write('x');", "document.writeln('x');",
];

test('K-UI-1: every AI page script fails lint when it writes HTML from a string', async () => {
  for (const file of aiPages) for (const source of writes) assert.equal(await hits(source, file), 1, `${file}: ${source}`);
});

test('K-UI-1: text rendering stays legal, the current AI page scripts pass, other pages are out of scope', async () => {
  assert.equal(await hits("document.body.textContent = 'x'; document.body.append(document.createElement('p'));", 'ai-chat.js'), 0);
  for (const file of aiPages) assert.equal(await hits(fs.readFileSync(path.join(cwd, file), 'utf8'), file), 0, file);
  assert.equal(await hits("document.body.innerHTML = 'x';", 'app.js'), 0);
});
