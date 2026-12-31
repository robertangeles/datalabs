// The review of a proposed change: draws main's diff rows as text. No claim, model change or undo here; ai-chat.js does those.
globalThis.openAiReviewDialog = function (host, { groups, provider, omitted, assistantNote, trace, sourceText }, { onAccept, onReject }) {
  const doc = host.ownerDocument;
  const add = (parent, tag, text = '', className = '') => {
    const node = doc.createElement(tag);
    node.className = className;
    node.textContent = text;
    parent.append(node);
    return node;
  };
  const button = (parent, text) => {
    const b = add(parent, 'button', text);
    b.type = 'button';
    return b;
  };
  const escape = text => '\\u' + text.charCodeAt(0).toString(16).padStart(4, '0');
  const name = text => String(text).replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060\u2066-\u2069\ufeff]/g, escape);
  const value = (v, description) => v === undefined ? '—' : description && typeof v === 'string'
    ? v.split(/\r\n?|\n/).map(name).join('\n') : name(typeof v === 'object' ? JSON.stringify(v) : v);
  const kinds = { e: 'entity', a: 'attribute', r: 'relationship', idx: 'index', ak: 'alternate key' };
  const fields = { t: 'type', pk: 'primary key', nn: 'not null', ident: 'identifying', card: 'cardinality', opt: 'optional', copt: 'child optional', cd: 'child cardinality', d: 'description' };
  // Accept installs every property of an added object, so each one is shown.
  const added = (item, title) => [name(title), ...Object.entries(fields).filter(([key]) => item[key] !== undefined)
    .map(([key, label]) => `${label}: ${value(item[key], key === 'd')}`)].join('\n');
  const order = ['deletion', 'rename', 'change', 'addition', 'description'];
  const rowsByRisk = order.map(risk => {
    const label = risk[0].toUpperCase() + risk.slice(1) + 's';
    // /seq/ rows are internal numbering counters: Accept installs them, the person has nothing to check.
    return { risk, label, rows: (groups.find(g => g.label === label)?.rows ?? []).filter(row => !row.path.startsWith('/seq/')) };
  });
  // Entity/index/key rows may omit entityId; their path still identifies the owner.
  const entityKey = row => row.path.startsWith('/e/') ? row.path.split('/')[2] : row.entityId?.replaceAll('~', '~0').replaceAll('/', '~1');
  const titles = new Map();
  for (const { rows } of rowsByRisk) for (const row of rows) {
    const title = row.entityName ?? (row.kind === 'e' ? row.name : undefined);
    if (title !== undefined) titles.set(entityKey(row), title);
  }
  const total = rowsByRisk.reduce((n, g) => n + g.rows.length, 0), deletions = rowsByRisk[0].rows.length;
  const dialog = add(host, 'dialog', '', 'wide');
  dialog.id = 'ai-review';
  add(dialog, 'h3', "Review the assistant's changes").id = 'ai-review-title';
  const counts = add(dialog, 'p', rowsByRisk.map(({ risk, rows }) => `${rows.length} ${risk}${rows.length === 1 ? '' : 's'}`).join(' · '));
  counts.id = 'ai-review-counts';
  counts.tabIndex = -1;
  dialog.setAttribute('aria-labelledby', 'ai-review-title');
  dialog.setAttribute('aria-describedby', counts.id);
  if (deletions) add(dialog, 'p', deletions === 1 ? 'This deletes 1 object. Undo restores it.' : `This deletes ${deletions} objects. Undo restores them.`);
  const diff = add(dialog, 'section', '', 'cw-grid');
  const source = `AI-generated, unverified${provider ? ` · ${name(provider)}` : ''}`;
  diff.setAttribute('aria-label', source);
  add(diff, 'p', source);
  if (trace) diff.append(globalThis.openAiReviewDialog.reasons(trace, sourceText));
  if (omitted) for (const line of value(omitted, true).split('\n')) add(diff, 'p', `Not included: ${line}`, 'ai-omissions');
  if (assistantNote) add(diff, 'p', `Assistant's note: ${value(assistantNote, true)}`, 'ai-note');
  for (const [i, { risk, label, rows }] of rowsByRisk.entries()) {
    if (!rows.length) continue;
    const fold = button(add(diff, 'h4'), `${label} (${rows.length})`);
    const table = add(diff, 'table');
    table.id = `ai-review-group-${i}`;
    fold.setAttribute('aria-controls', table.id);
    table.hidden = !trace && total > 20 && i > 1;
    const reflect = () => fold.setAttribute('aria-expanded', String(!table.hidden));
    reflect();
    fold.addEventListener('click', () => { table.hidden = !table.hidden; reflect(); });
    const header = add(add(table, 'thead'), 'tr');
    for (const title of ['Object', 'Before', 'After']) add(header, 'th', title).scope = 'col';
    const entities = new Map();
    for (const row of rows) {
      const [, , , field, , attrField] = row.path.split('/');
      const key = entityKey(row);
      if (!entities.has(key)) entities.set(key, []);
      entities.get(key).push({ row, field: row.kind === 'a' ? attrField : field });
    }
    for (const [key, entityRows] of entities) {
      const body = add(table, 'tbody');
      const heading = add(add(body, 'tr', '', 'cw-row cw-sub'), 'th', name(titles.get(key) ?? (key === undefined ? 'Model' : 'Entity')));
      heading.scope = 'rowgroup';
      heading.colSpan = 3;
      for (const { row, field } of entityRows) {
        const tr = add(body, 'tr', '', `cw-row lvl3${i === 0 ? ' destructive' : ''}`);
        const object = add(tr, 'th');
        object.scope = 'row';
        if (i === 0) add(object, 'span', '⚠', 'tag bad').setAttribute('aria-hidden', 'true');
        const action = i === 0 ? 'Drop ' : i === 3 ? 'Add ' : '';
        const kind = kinds[row.kind] ?? 'object';
        const detail = i === 2 && field ? ` · ${name(fields[field] ?? field)}` : '';
        object.append(doc.createTextNode(`${action}${kind}${row.name === undefined ? '' : ` ${name(row.name)}`}${detail}`));
        for (const item of [row.before, row.after]) add(tr, 'td', item && typeof item === 'object' && (i === 0 || i === 3)
          ? i === 3 ? (trace && row.summary ? value(row.summary, true) : added(item, row.name ?? kind)) : name(row.name ?? kind) : value(item, risk === 'description'));
      }
    }
  }
  const check = deletions ? add(add(dialog, 'label', '', 'inl'), 'input') : null;
  if (check) {
    check.type = 'checkbox';
    check.parentElement.append(doc.createTextNode(`I have reviewed the ${deletions} deletion${deletions === 1 ? '' : 's'}`));
  }
  const menu = add(dialog, 'menu');
  const accept = button(menu, 'Accept all (one undo step)');
  const ready = () => !check || check.checked;
  accept.disabled = !ready();
  check?.addEventListener('change', () => { accept.disabled = !ready(); });
  let accepted = false;
  let confirmation;
  const canAccept = event => event.isTrusted && dialog.open && ready();
  const finish = event => {
    if (!canAccept(event)) return;
    accepted = true;
    confirmation?.close();
    dialog.close();
    onAccept(event);
  };
  accept.addEventListener('click', event => {
    if (!canAccept(event) || confirmation) return;
    if (deletions <= 5 && total <= 50) return finish(event);
    const prompt = confirmation = add(dialog, 'dialog');
    add(prompt, 'h3', 'Confirm all changes').id = 'ai-review-confirm-title';
    add(prompt, 'p', `${total} changes including ${deletions} deletions. Accept all as one undo step?`).id = 'ai-review-confirm-summary';
    prompt.setAttribute('aria-labelledby', 'ai-review-confirm-title');
    prompt.setAttribute('aria-describedby', 'ai-review-confirm-summary');
    const actions = add(prompt, 'menu');
    const cancel = button(actions, 'Cancel');
    cancel.autofocus = true;
    cancel.addEventListener('click', () => prompt.close());
    button(actions, 'Confirm and accept all').addEventListener('click', e => { if (prompt.open) finish(e); });
    prompt.addEventListener('close', () => { prompt.remove(); confirmation = undefined; });
    prompt.showModal();
  });
  button(menu, 'Reject').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { dialog.remove(); if (!accepted) onReject(); });
  dialog.showModal();
  counts.focus();
  return dialog;
};
// The chat and modal quote the same approved source, never assistant-supplied excerpts.
globalThis.openAiReviewDialog.reasons = ({ why, gaps, question, missing, followUp, noRelationship }, text) => {
  const lines = text.split(/\r\n?|\n/), block = document.createElement(question ? 'section' : 'details');
  const add = (parent, tag, value = '') => parent.appendChild(Object.assign(document.createElement(tag), { textContent: value }));
  block.style.cssText = 'overflow-wrap:anywhere;user-select:text';
  if (question) add(block, 'h4', 'One question before I propose changes');
  else { block.open = true; add(block, 'summary', 'Why this design'); }
  add(block, 'small', 'AI-generated, unverified');
  if (noRelationship) add(block, 'p', 'No relationship has been added to this model. The document describes a requirement, not an applied change.');
  const entry = (parent, { line, manyLine, reason, unverified }) => {
    const row = add(parent, parent === block ? 'p' : 'li');
    const [heading, ...facts] = reason.split('\n');
    add(row, 'strong', heading);
    for (const fact of facts) add(row, 'span', fact).style.display = 'block';
    const decision = /^your decision:/i.test(reason);
    const assumed = !unverified && /\b(?:assume[ds]?|assumption)\b/i.test(reason);
    const label = line ? (decision ? 'AI-suggested context' : 'AI-suggested source') : (assumed ? 'Assumption' : 'No source cited. Check against the document.');
    if (!decision || line) add(row, 'small', label).style.display = 'block';
    for (const n of new Set([line, manyLine])) if (n) {
      const quote = add(row, 'span', `“${lines[n - 1].replace(/^\s*[-*+]\s+/, '')}” · Line ${n}`);
      quote.style.color = 'var(--muted,inherit)'; quote.style.display = 'block';
    }
  };
  for (const item of why) entry(block, item);
  if (gaps.length) {
    add(block, 'h4', 'Not added to the model');
    const list = add(block, 'ul');
    for (const item of gaps) entry(list, item);
  }
  if (!followUp && missing.length) add(block, 'small', `Not cited from the document: ${missing.length === 1 ? 'line' : 'lines'} ${missing.join(', ')}`).style.color = 'var(--muted,inherit)';
  if (question) add(add(block, 'p'), 'strong', question);
  return block;
};
