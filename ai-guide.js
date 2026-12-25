// Guide me: from a business need to a finished model, one step at a time in the Help panel. Injected by ai-main.js, like ai-ui.js.
// It never changes the model: the user does each step, and Next reads the model to check it. Help from the assistant goes through ai-chat.js,
// with its preview, review, accept and undo.
const AI_GUIDE = (() => {
  const names = list => list.slice(0, 3).map(e => e.n).join(', ') + (list.length > 3 ? ` and ${list.length - 3} more` : '');
  const numbered = e => { // Phone 1, Phone 2: a list stored as columns
    const stems = e.a.map(a => a.n.match(/^(.*\D)\d+$/)?.[1].toLowerCase()).filter(Boolean);
    return stems.length > new Set(stems).size;
  };
  // click: [Help article id, its exact words]. test/ai-guide.pretest.js fails when an article no longer says them.
  // check(M, level): what is still missing, or '' when the step is done.
  const STEPS = [
    { title: 'Find the entities',
      why: 'A model starts from what the business does, not from tables. Write the need in one paragraph and underline the nouns. A noun is an entity if there are many of it and you keep facts about each one. "Customers order products" gives Customer, Order and Product.',
      click: [['first-model', 'Choose **Home > New Project**, type a name such as `Bookshop`, leave **An empty project** selected, then pick a folder to keep it in.'],
        ['first-model', 'Choose **Design > Entity**, click an empty spot on the diagram, type `Customer` and press Enter. Press Esc when you are done placing entities.']],
      ask: 'Can you say what one instance of each entity is? A noun that is only one fact, such as Email, belongs inside an entity.',
      check: M => (M.e.length < 2 ? 'Add at least two entities.' : '') },
    { title: 'Give each entity a key',
      why: 'The key tells one instance from every other. It must be unique, never empty, and must not change. An entity that depends on another, such as Order Line, can take part of its key from its parent in the next step.',
      click: [['entity-editor', 'Double-click an entity (or right-click it and choose **Edit Entity**).'],
        ['first-model', 'On the **Attributes** tab press **+ Attribute**, name it `Customer Identifier` and tick **PK**: that is its **key**.'],
        ['keys-extra', '**Alternate key**: a second thing that must be unique, like Email on Customer. Give it a name and tick its columns on the **Keys** tab.']],
      ask: 'If the key is a made-up number, what stops the same customer being added twice? Make that business fact an alternate key.',
      check: M => { const bad = M.e.filter(e => !e.a.some(a => a.pk)); return bad.length ? `No key yet: ${names(bad)}. If its key will come from a parent, choose Skip.` : ''; } },
    { title: 'Connect the entities',
      why: 'A relationship is a business rule. Read it both ways: one customer places many orders; each order belongs to one customer. When both sides are "many", add an entity between them, such as Order Line, and draw an identifying relationship to it from each side.',
      click: [['keys-rel', 'Choose **Design > Relationships** and the kind.'], ['keys-rel', 'Click the **parent** entity first.'], ['keys-rel', 'Click the **child** entity second.'],
        ['keys-rel', '**Non-identifying, mandatory** (the usual one): every child row points at one parent.'],
        ['keys-rel', '**Identifying**: the child cannot exist without the parent and its key *includes* the parent\'s key'],
        ['keys-rel', 'If you click them the wrong way round, press Ctrl+Z and try again.']],
      ask: 'Can a child exist without its parent? If yes, the relationship is optional.',
      check: M => {
        if (M.r.some(r => r.card === 'N:M')) return 'A many-to-many relationship is left. Replace it with an entity between the two sides.';
        const alone = M.e.filter(e => !M.r.some(r => r.p === e.id || r.c === e.id));
        if (alone.length) return `Not connected yet: ${names(alone)}.`;
        const bad = M.e.filter(e => !e.a.some(a => a.pk));
        return bad.length ? `Still no key: ${names(bad)}.` : '';
      } },
    { title: 'Add the details and normalise',
      why: 'Store each fact once, in the entity it describes. One value per column, no lists. Every non-key fact must depend on the whole key and on nothing else. A customer address on every order must be changed in many places, so it belongs on Customer. A price copied onto an order line is history, so it stays.',
      click: [['entity-editor', 'Double-click an entity (or right-click it and choose **Edit Entity**).'],
        ['entity-editor', '**Attributes**: the columns, as a grid you can add to, delete from and reorder.'],
        ['entity-editor', 'Nothing is saved until you press **OK**, and OK is one undo step.']],
      ask: 'For each column: does it describe this entity, or something it points at? DataLabs cannot check that rule for you.',
      check: M => {
        const list = M.e.filter(numbered); if (list.length) return `Numbered columns look like a list: ${names(list)}. Move them to their own entity, or choose Skip if they are not a list.`;
        const bare = M.e.filter(e => !e.a.some(a => !a.pk && !a.fk) && !M.r.some(r => r.c === e.id));
        return bare.length ? `Only a key so far: ${names(bare)}.` : '';
      } },
    { title: 'Name and define everything',
      why: 'People reuse a model only when they agree what its words mean. Use one singular business noun per entity, the same word for the same thing everywhere, and one sentence that defines it.',
      click: [['entity-editor', '**Definition** (also written to the database as a comment) and **Note** have their own tabs'],
        ['naming', 'Create one under **Data Dictionary > Naming Conventions** or with **Govern > Naming Convention Editor**; give it a name first.'],
        ['naming', 'Open **Govern > Apply Naming Convention**, choose the template and the source (Logical to Physical writes table and column names), tick the objects, **Run Translation**, then **OK**.']],
      ask: 'Would a new colleague read each definition and pick the same real thing? A naming convention is optional in a small model.',
      check: M => { const bad = M.e.filter(e => !e.d?.trim()); return bad.length ? `No definition yet: ${names(bad)}.` : ''; } },
    { title: 'Design the physical tables',
      why: 'The logical model says what is true; the physical model says how one database stores it. Choose the narrowest type that fits, exact decimals for money, and Not null unless "unknown" has a meaning. Add an index for columns you search or join on a lot; each one slows writes.',
      click: [['first-model', 'Change **Model level** (above the diagram) to **Physical** and choose a **Database** such as PostgreSQL.'],
        ['entity-editor', 'Double-click an entity (or right-click it and choose **Edit Entity**).'],
        ['entity-editor', 'At the Physical level this tab is called **Columns**.'],
        ['entity-editor', 'The Attributes tab is the grid for everyday edits: names, types, keys and not null'],
        ['keys-extra', '**Inversion entry / index**: not a rule, only speed. Add one on the **Keys** tab for columns you search or join on a lot.']],
      ask: 'Does every type fit the largest real value you expect?',
      check: (M, level) => {
        const bad = M.e.filter(e => e.a.some(a => !a.t && !a.fk && !a.dom && !a.udt));
        return bad.length ? `A column has no data type: ${names(bad)}.` : level === 'physical' ? '' : 'Change Model level to Physical.';
      } },
    { title: 'Review and save',
      why: 'A last check finds what would stop the database being built. Then read your paragraph again: every sentence should have a place in the model.',
      click: [['first-model', 'Choose **Govern > Validate Model**. The panel under the diagram opens and lists anything that would stop the database being built'],
        ['first-model', 'Choose **Exchange > SQL Script** and pick where to save the `.sql` file.'], ['first-model', 'Press **Ctrl+S**.']],
      ask: 'Is the Validate Model list free of errors, and does the model answer every sentence of the need?',
      check: () => '' },
  ];
  return { STEPS };
})();
if (typeof module !== 'undefined') module.exports = AI_GUIDE;
else (() => {
  const { STEPS } = AI_GUIDE, reached = new WeakMap(); // document -> its step, for this run only
  const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const button = (textContent, onclick) => el('button', { type: 'button', textContent, onclick });
  const rich = text => text.split(/(\*\*.+?\*\*|`.+?`)/).map(s => (s.startsWith('**') ? el('b', { textContent: s.slice(2, -2) }) : s.startsWith('`') ? el('code', { textContent: s.slice(1, -1) }) : s.replace(/\*(\w+)\*/g, '$1')));
  function show() {
    openHelp('guide-me');
    const doc = curDoc, at = reached.get(doc) ?? 0, body = $('hc-body');
    const go = n => { reached.set(doc, n); show(); };
    if (at === STEPS.length) {
      return body.replaceChildren(el('h3', { textContent: 'You reached the end of the guide' }), el('p', { textContent: 'Steps you skipped were not checked. Start again to check them.' }),
        el('p', {}, button('Start again', () => go(0)), ' ', button('Close', closeHelp)));
    }
    const s = STEPS[at], said = el('p', { role: 'status' });
    const next = () => { if (doc !== curDoc) return show(); const missing = s.check(M, VIEW); if (missing) said.textContent = missing; else go(at + 1); };
    // The words are only a start: the user edits them, and the title picks the assistant's topic guide.
    const help = (mode, wish) => {
      if (doc !== curDoc) return show();
      if (mode === 'propose' && VIEW !== 'logical') { said.textContent = 'The assistant can change only the logical model. Change Model level to Logical first.'; return; }
      CMDS.askAssistant({ mode, question: `I am on the step "${s.title}". ${wish}\nIn my own words: `, done: show });
    };
    const back = button('Back', () => go(at - 1)); back.disabled = !at;
    body.replaceChildren(el('p', { className: 'hc-meta', textContent: `Guide me: step ${at + 1} of ${STEPS.length}` }), el('h3', { textContent: s.title }),
      el('h4', { textContent: 'Why' }), el('p', { textContent: s.why }),
      el('h4', { textContent: 'Where to click' }), el('ul', {}, ...s.click.map(([, text]) => el('li', {}, ...rich(text)))),
      el('h4', { textContent: 'Check' }), el('p', { textContent: s.ask }), said,
      el('h4', { textContent: 'Help from the assistant' }), el('p', { textContent: 'Add your question or what the business needs. You see the exact request before you send it, and you review every change before it is made.' }),
      el('p', {}, button('Ask about this step', () => help('ask', 'Look at my model and tell me what to do next.')), ' ',
        button('Suggest changes', () => help('propose', 'Propose the changes this step needs, following any advice you already gave.'))),
      el('p', {}, back, ' ', button('Next', next), ' ', button('Skip', () => go(at + 1)), ' ', button('Stop', closeHelp)));
  }
  CMDS.guideMe = show;
  $('ai-open').before(Object.assign(button('Guide me', show), { id: 'ai-guide' }));
})();
