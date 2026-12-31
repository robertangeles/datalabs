// Review My Model (preview only: ai-main.js injects this file). DataLabs' own checks, worst first, each with a reason and a fix.
// Every finding in the first list is a checked fact from validate, lint and lintNaming. The AI opinion below it goes through
// the AI Assistant: the user previews and sends each request, and each fix gets its own review, accept and undo.
(() => {
  const RANK = { error: 0, warn: 1, info: 2 }, WORD = { error: 'Error', warn: 'Warning', info: 'Note' };
  const RULES = [ // [message pattern, why it matters, how to fix it]
    [/has no primary key/, 'Rows cannot be told apart, and other tables cannot point to this one.', 'Open the entity and mark the column or columns that identify a row as the primary key.'],
    [/Two entities map to table/, 'The database cannot create two tables with one name.', 'Rename one entity, or give it a different table name.'],
    [/has two columns named/, 'The database cannot create a table with a repeated column name.', 'Rename or delete one of the two columns.'],
    [/has no data type/, 'The database cannot create a column without a type.', 'Open the entity and choose a data type for the column.'],
    [/is longer than/, 'The database rejects or cuts off a value this long.', 'Shorten the name or the length in the Entity Editor.'],
    [/which is not in the glossary/, 'Readers may not know what the word means, or another word is used for the same thing.', 'Use the glossary word, or add this word to the glossary.'],
    [/ is not (snake_case|camelCase|PascalCase)/, 'Mixed naming makes names hard to guess when writing queries.', 'Rename it to follow the naming style of this model.'],
  ];
  const OTHER = { error: ['The database script would be wrong or would fail.', 'Change the object named above, then run the review again.'],
    warn: ['The database may not behave the way the model says.', 'Check the object named above and change it if this is not what you meant.'],
    info: ['The script runs, but some meaning is not carried to the database.', 'No change is needed unless that meaning matters to you.'] };

  function findings() {
    const damaged = validate(M), picked = [...new Set([sel, ...multi])].map(id => ent(M, id)).filter(Boolean);
    const all = [...(damaged ? [{ level: 'error', msg: damaged }] : []), ...lint(M, tgt()), ...NAMING.lintNaming(M)];
    // A selection shows its own findings, plus errors about the whole model (they stop its script too).
    const list = all.filter(f => !picked.length || (f.ids ? picked.some(e => f.ids.includes(e.id)) : f.level === 'error')).sort((a, b) => RANK[a.level] - RANK[b.level]);
    return { list, picked };
  }

  const el = (tag, props, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  const head = el('p', { role: 'status' }), body = el('ol'), opinion = el('div', {});
  const opinions = new WeakMap(); // document -> the last AI answer, for this run only
  const ASK = 'Review this model as a senior data modeller, including what the target database needs for keys, unique values and indexes. Also check for facts copied from another table, history lost when a value such as pay is overwritten, wrong money types, and personal data with no stated purpose. Give your own judgement on design and naming problems, worst first, in plain words. Do not repeat basic checks such as missing keys or types. One problem per line, at most 12 lines, no other text, each as: problem. Why: reason. Fix: change. For a standalone table rename with no other action or prerequisite, use: CurrentName has an unclear name. Why: readers cannot identify it. Fix: rename it to NewName. For other fixes, include any prerequisites in the same finding.';
  const ai = (text, how, to, fix) => { dlg.close(); openAiChat(text, how, to, fix); };
  // One line per problem: a Why or Fix on its own line, or text below a bare "Why:", joins the line above.
  const oneLine = s => s.replace(/\n\s*(?:(?:[-•*]|\d+[.)])\s+)?(?=[*_]*(?:why|fix)[*_ ]*:)/gi, ' ').replace(/\b((?:why|fix)[*_ ]*:[*_ ]*)\n\s*/gi, '$1 ');
  const heard = doc => (answer, source) => { opinions.set(doc, { lines: oneLine(answer).split('\n').map(s => s.trim()).filter(Boolean), source }); if (curDoc === doc) CMDS.reviewModel(); };
  function showOpinion() {
    const said = opinions.get(curDoc);
    opinion.replaceChildren(...(said ? [el('h4', { textContent: 'AI opinion, not checked' }), el('p', {}, el('small', { textContent: said.source })),
      el('ol', {}, ...said.lines.map(line => el('li', {}, el('p', {}, el('b', { textContent: 'AI opinion: ' }), line),
        el('button', { type: 'button', className: 'review-ask-ai', textContent: 'Fix this one', onclick: () => ai(`Make only the change that fixes this one problem, and nothing else: ${line}`, 'propose', undefined, line) }))))] : []));
  }
  const dlg = el('dialog', { id: 'review-dlg', className: 'wide', ariaLabel: 'Review My Model' }, el('h3', { textContent: 'Review My Model' }), head, body, opinion,
    el('menu', {}, el('button', { type: 'button', className: 'review-ask-ai', textContent: 'Ask the AI', onclick: () => ai(ASK, 'ask', heard(curDoc)) }), el('button', { type: 'button', textContent: 'Close', onclick: () => dlg.close() })));
  document.body.append(dlg);

  CMDS.reviewModel = () => {
    const { list, picked } = findings();
    head.textContent = `${picked.length ? `Selection (${picked.length})` : 'Whole model'}, ${tgt()}: ${list.length ? `${list.length} finding${list.length === 1 ? '' : 's'}, worst first.` : 'no problems found.'}`;
    body.replaceChildren(...list.map(f => {
      const [, why, fix] = RULES.find(([re]) => re.test(f.msg)) || [null, ...OTHER[f.level]];
      return el('li', {}, el('p', { className: `chk-${f.level}` }, el('b', { textContent: `${WORD[f.level]} · Checked fact: ` }), f.msg),
        el('p', { textContent: `Why: ${why}` }), el('p', { textContent: `Fix (advice): ${fix}` }));
    }));
    showOpinion();
    dlg.showModal();
  };
  const validateButton = $('bar').querySelector('[data-cmd=checks]'), button = validateButton.cloneNode(true);
  button.dataset.cmd = 'reviewModel'; button.title = 'List the problems in the model or selection, worst first'; button.ariaLabel = button.querySelector('.lb').textContent = 'Review My Model'; delete button.dataset.tip0;
  validateButton.after(button);
})();
