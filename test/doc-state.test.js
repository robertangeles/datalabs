// run: node test/doc-state.test.js. The renderer's per-document state (docstate.js): every swapped variable round-trips exactly, a new document shares nothing with another,
// and app.js cannot gain a top-level `let` that is neither swapped per document nor named as shared here.
const assert = require('assert'), fs = require('fs'), path = require('path');
const DOCST = require('../docstate.js');

// ---- a variable table over plain locals, like app.js's (get / set / init per name)
const mk = () => {
  const live = {}, t = {};
  for (const n of DOCST.NAMES) t[n] = { get: () => live[n], set: v => (live[n] = v), init: () => ({ fresh: n, set: new Set(), list: [] }) };
  return { live, t };
};

{ // bind refuses a table that is out of step with NAMES
  const { t } = mk(); const bad = { ...t }; delete bad.hist; assert.throws(() => DOCST.bind(bad), /missing hist/);
  assert.throws(() => DOCST.bind({ ...t, extra: t.M }), /unknown extra/);
  assert.throws(() => DOCST.bind(t).apply({}), /lacks M/);
}

{ // capture -> overwrite everything -> apply: every variable is back, the very same objects (not copies)
  const { live, t } = mk(), D = DOCST.bind(t);
  for (const n of DOCST.NAMES) live[n] = { n, set: new Set([n]), map: new Map([[n, [1, { deep: n }]]]), list: [n, 1, null] };
  Object.assign(live, { hi: 3, dirty: true, sel: 'e1', saved: null, lastT: 1700000000000, VIEW: 'physical', cur: '/tmp/a.erm', recTimer: 0, repo: null, drag: undefined });
  const before = { ...live }, s = D.capture();
  for (const n of DOCST.NAMES) live[n] = 'other document';
  D.apply(s);
  for (const n of DOCST.NAMES) { assert.strictEqual(live[n], before[n], `${n} is back as it was`); assert.strictEqual(s[n], before[n], `${n} was captured, not copied`); }
}

{ // a fresh document has every name and shares no object with another fresh one
  const { t } = mk(), D = DOCST.bind(t), a = D.fresh(), b = D.fresh();
  assert.deepStrictEqual(Object.keys(a).sort(), [...DOCST.NAMES].sort());
  for (const n of DOCST.NAMES) assert.notStrictEqual(a[n], b[n], `${n} is not shared between new documents`);
}

// ---- app.js: the real table lists exactly NAMES, and no top-level `let` escapes both lists
const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
{
  const table = src.slice(src.indexOf('DOCST.bind({'), src.indexOf('const docState'));
  const names = [...table.matchAll(/(\w+): acc\(/g)].map(m => m[1]);
  assert.deepStrictEqual(names.slice().sort(), [...DOCST.NAMES].sort(), 'app.js binds exactly the names docstate.js lists');
}
// Shared by every document, or transient and not a document's: a new top-level `let` of app.js must be put here on purpose or in docstate.js NAMES.
const SHARED = new Set(['cv', // (derived from `active`: the canvas of the pane in use)
  'toastTimer', 'myEmail', 'askingFk', 'linSvg', 'macSaved', 'macId', 'macOut', 'macBusy', 'pnFile', 'pnExample', 'glSel', 'glSg', // timers and dialogs: a dialog is closed before the document changes
  'mvClip', 'docSeq', 'modelSeq', 'curDoc', 'busy', 'tabsHtml', // the document machinery itself
  'repoOpens']); // numbers every opening of a project across all documents (repo.opened is per document, inside repo)
const declared = [];
for (const m of src.matchAll(/^let /gm)) { // each statement: names before `=` at bracket depth 0, up to the `;`
  let i = m.index + 4, depth = 0, q = '', start = i;
  const take = end => { const part = src.slice(start, end).trim(), id = /^([A-Za-z_$][\w$]*)/.exec(part); if (id) declared.push(id[1]); };
  for (; i < src.length; i++) {
    const c = src[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = ''; continue; }
    if (c === '/' && src[i + 1] === '/') { while (src[i] !== '\n') i++; continue; }
    if ('\'"`'.includes(c)) q = c; else if ('([{'.includes(c)) depth++; else if (')]}'.includes(c)) depth--;
    else if (c === ',' && depth === 0) { take(i); start = i + 1; } else if (c === ';' && depth === 0) { take(i); break; }
  }
}
assert.ok(declared.length > 30 && declared.includes('M'), 'the scan found the declarations: ' + declared.length);
for (const n of declared) assert.ok(DOCST.NAMES.includes(n) || SHARED.has(n), `top-level let ${n} in app.js is neither per document (docstate.js) nor shared (this test)`);
for (const n of DOCST.NAMES) assert.ok(declared.includes(n) || new RegExp(`^(?:const|let) ${n}\\b`, 'm').test(src) || n === 'V' || n === 'PANES', `${n} is declared in app.js`);
console.log('doc-state: ok');
