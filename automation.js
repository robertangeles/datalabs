// Macros (pure): run a user's JavaScript against a COPY of the model, with a small toolbox, and return the changed model plus what it printed.
// This file only defines how a macro runs (the built-in examples are data, in automation-examples.js). WHERE it runs is what makes it safe: main.js runs it in a hidden,
// sandboxed window with no Node, no network and no files, and validates whatever model comes back before the page sees it.
// The app's own page never loads this file (its CSP forbids eval, and a test keeps it that way).
//   model   the copy to change (plain object: model.e entities, model.r relationships, model.views, model.domains ...)
//   tools   helper functions (see TOOLS below)      print(...)   adds a line to the log      output(text)   text the user can save to a file
//   view({zoom, disp, select})   asks the PAGE for what is not in the model: zoom in percent, display options of the diagram on screen, the selected entities (main.js cleans it, the page applies it)
const MACRO = (() => {
  const node = typeof require === 'function';
  const MD = node ? require('./model.js') : { uid, ent, attr, root, type, addRel, resolveNM, delAttr, delRel, detachRel, delEntity, delView, delDomain, setIdent, setSub, entNameProblem };
  const DDL = node ? require('./ddl.js') : { physName, tname, cname, mapType };
  const LN = node ? require('./lineage.js') : LIN;
  const LIMITS = { code: 100000, ms: 10000, out: 5e6, logLines: 1000, logLine: 2000 };

  // A new entity with a default integer key, placed on the next free grid spot. Returns it.
  function addEntity(M, name, opts = {}) {
    const n = M.e.length, e = { id: MD.uid(), n: String(name), x: 80 + 240 * (n % 4), y: 60 + 170 * Math.floor(n / 4), a: [] };
    if (opts.key !== false) e.a.push({ id: MD.uid(), n: 'id', t: 'INTEGER', pk: true, ai: true });
    M.e.push(e);
    return e;
  }
  // A new column on an entity: {n, t, pk?, nn?, uq?, def?, d?}. Returns it.
  function addAttribute(M, entityId, spec) {
    const e = MD.ent(M, entityId);
    if (!e) throw new Error('addAttribute: no entity with id ' + entityId);
    const a = { id: MD.uid(), pk: false, ...spec };
    e.a.push(a);
    return a;
  }
  // Frozen, so a macro cannot swap a helper out from under a later step of itself.
  const TOOLS = Object.freeze({
    uid: MD.uid, ent: MD.ent, attr: MD.attr, root: MD.root, type: MD.type, addRel: MD.addRel, resolveNM: MD.resolveNM, delAttr: MD.delAttr, delRel: MD.delRel,
    detachRel: MD.detachRel, delEntity: MD.delEntity, delView: MD.delView, delDomain: MD.delDomain, setIdent: MD.setIdent, setSub: MD.setSub, entNameProblem: MD.entNameProblem,
    physName: DDL.physName, tname: DDL.tname, cname: DDL.cname, mapType: DDL.mapType, addEntity, addAttribute,
    addSystem: LN.addSystem, addFlow: LN.addFlow, trace: LN.trace, describe: LN.describe, addRule: LN.addRule, addDataFlow: LN.addDataFlow, addComponent: LN.addComponent, addTransformation: LN.addTransformation, connectStream: LN.connectStream, setIO: LN.setIO,
  });

  const fmt = v => (typeof v === 'string' ? v : (() => { try { return JSON.stringify(v); } catch { return String(v); } })());
  // Run `code` (a function body) against a copy of `model`. Throws what the macro throws. Not isolated by itself: see the note at the top.
  function run(code, model) {
    if (typeof code !== 'string' || code.length > LIMITS.code) throw new Error(`The automation script is longer than ${LIMITS.code} characters.`);
    const M = JSON.parse(JSON.stringify(model)), log = [];
    let out = '', asked = {};
    const print = (...a) => { if (log.length < LIMITS.logLines) log.push(a.map(fmt).join(' ').slice(0, LIMITS.logLine)); };
    const output = t => { out = String(t).slice(0, LIMITS.out); };
    const view = o => { if (o && typeof o === 'object') for (const k of ['zoom', 'disp', 'select']) if (k in o) asked[k] = o[k]; };
    new Function('model', 'tools', 'print', 'output', 'view', '"use strict";\n' + code)(M, TOOLS, print, output, view);
    return { model: M, log, out, view: asked };
  }

  return { LIMITS, TOOLS, run, addEntity, addAttribute };
})();
if (typeof module !== 'undefined') module.exports = MACRO;
