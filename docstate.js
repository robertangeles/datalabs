// The renderer's per-document state (pure; shared by the page and the node test). The page holds several documents but keeps ONE set of free globals (M, sel, hist ...) that
// ~900 sites read; opening another document copies these globals out into the old document's record and in from the new one (app.js docState / applyDoc / activate).
// NAMES is the one list of what is per document. app.js binds an accessor for each (DOCST.bind) and throws at load if one is missing or extra, and test/doc-state.test.js
// checks that every top-level `let` of app.js is either listed here or named as shared there, so a new per-document variable cannot be forgotten silently.
const DOCST = (() => {
  const NAMES = [
    'M', 'cur', 'sel', 'mode', 'pend', 'pendSc', 'drag', 'pan', 'recTimer', 'repo', 'dirty', 'hist', 'hi', 'saved', 'lastKey', 'lastT', 'notes', 'editorRevision', 'contentRevision', // the model and its history
    'VIEW', 'V', 'active', 'paneLayout', 'PANES', 'curDg', 'multi', // what is on screen: level, zoom/pan, the two diagram windows, the sub model, the selection
    'verTab', 'versions', 'picked2', 'verDiffScript', 'conflictList', 'branchList', 'chosen', // the repository dialog
    'openSections', 'warned', // the model panel
    'marquee', 'amove', 'mvSel', 'bend', 'dock', 'vdrag', 'resz', 'izoom', 'lastDown', // a gesture in progress (it belongs to the model it started on)
  ];
  // t: name -> {get(), set(v), init()}; get returns what set takes back, init a fresh value for a new document (never shared with another document)
  function bind(t) {
    const miss = NAMES.filter(n => !t[n]), extra = Object.keys(t).filter(n => !NAMES.includes(n));
    if (miss.length || extra.length) throw new Error(`per-document state out of step: missing ${miss.join(',') || '-'}, unknown ${extra.join(',') || '-'}`);
    const all = f => Object.fromEntries(NAMES.map(n => [n, f(t[n])]));
    return { capture: () => all(a => a.get()), apply: s => { const bad = NAMES.filter(n => !(n in s)); if (bad.length) throw new Error('document state lacks ' + bad.join(',')); for (const n of NAMES) t[n].set(s[n]); }, fresh: () => all(a => a.init()) };
  }
  return { NAMES, bind };
})();
if (typeof module !== 'undefined') module.exports = DOCST;
