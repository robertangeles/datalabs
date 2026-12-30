// run: node --test test/ai-help.pretest.js: the dormant AI Help matches the shipped-dark contract. No app, no network.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const AI_HELP = require('../ai-help.js'), { PROVIDER_TERMS } = require('../ai-providers.js'), { DISCLOSURE } = require('../ai-setup.js');
const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const all = JSON.stringify(AI_HELP);

test('dormant: no page or Help index reaches the articles', () => {
  for (const f of ['index.html', 'help.js', 'helpcentre.js', 'options-dialog.js']) assert.doesNotMatch(src(f), /ai-help|AI_HELP|'ai-setup'/, f);
});

test('labels, F10 local wording and data scope match the code; no Cloud probe or secrets', () => {
  const ui = src('ai-first-run.js') + src('ai-setup.js');
  for (const label of ['Local', 'OpenAI', 'OpenRouter', 'Continue', 'Cancel', 'Turn on', 'Accept', 'Find models', 'Use this model', 'Try again', 'Advanced']) {
    assert.ok(all.includes(`**${label}`) && ui.includes(`'${label}'`), label);
  }
  for (const line of PROVIDER_TERMS.local.text.split('\n')) assert.ok(all.includes(line), line);
  assert.ok(DISCLOSURE.includes('excluding restricted classifications') && all.includes('excluding restricted classifications'));
  assert.match(all, /does not contact the provider/);
  assert.doesNotMatch(all, /sk-[A-Za-z0-9]{8}|AIza[\w-]{10}/);
});

test('chat Help promises no excluded-table sharing: chat has no control for it', () => {
  for (const f of ['ai-chat.js', 'ai-ui.js', 'ai-guide.js']) assert.doesNotMatch(src(f), /shareOnce|ai\.exclusions/, f);
  assert.doesNotMatch(all, /one-time sharing|share[^.]*excluded table/i);
});

test('every related link resolves', () => {
  const ids = AI_HELP.map(a => a.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const a of AI_HELP) for (const id of a.see) assert.ok(ids.includes(id), id);
});
