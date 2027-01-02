// AI Assistant preview, send and cancel through the real main handlers. Synthetic loopback servers only.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, until, trackAiPreviews } = require('../helpers');
const { createProvider, answer, hang, echoKeyInBody, status } = require('../ai-fakes/provider');
const { createTlsProvider } = require('../ai-fakes/tls-provider');

const { syncFks, syncConcepts, syncPhysical, descMark } = require('../../model');

const KEY = 'k'.repeat(16);
const table = (id, extra) => ({ id, n: `Table_${id}`, a: [{ id: `${id}_c`, n: `col_${id}`, pk: true }], ...extra });
const model = restricted => ({ name: 'Shop', r: [], e: [table('t1'), table('t2', restricted && { sec: { cls: 'restricted' } })] });

// before(userData) runs ahead of the launch, so it can damage the audit files.
async function start(fake, { provider = 'local', before } = {}) {
  const ud = tmp(), log = path.join(ud, 'ai-audit.jsonl');
  fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
  before?.(ud);
  const { app, page } = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1' } });
  await stub(app, 'showMessageBox', { response: 1 });
  await app.evaluate(({ safeStorage }) => Object.assign(safeStorage, {
    isAsyncEncryptionAvailable: async () => true, getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptStringAsync: async t => Buffer.from([...t].reverse().join('')),
    decryptStringAsync: async b => ({ result: [...String(b)].reverse().join('') }),
  }));
  assert.deepStrictEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
  assert.deepStrictEqual(await page.evaluate(p => api.ai.acceptTerms(p), provider), { ok: true });
  const docId = await page.evaluate(() => curDoc.id);
  return { app, page, log, docId,
    preview: extra => page.evaluate(r => api.ai.preview(r), { docId, model: model(), provider, modelName: 'synthetic-model', mode: 'ask', question: 'First question', ...extra }),
    // Main-handler tests supply a reviewed intent; renderer calls must not be able to do so.
    send: (p, id = docId) => provider === 'local' ? app.evaluate(({ ipcMain, BrowserWindow }, [docId, previewId]) => {
      const sender = BrowserWindow.getAllWindows()[0].webContents;
      return ipcMain._invokeHandlers.get('ai:send')({ sender, senderFrame: sender.mainFrame }, { docId, previewId, intent: 'reviewed' });
    }, [id, p.previewId]) : page.evaluate(([d, v]) => api.ai.send(d, v), [id, p.previewId]),
    acknowledge: p => page.evaluate(([d, v]) => api.ai.acknowledge(d, v), [docId, p.previewId]),
    rows: () => fs.readFileSync(log, 'utf8').trim().split('\n').map(x => JSON.parse(x)) };
}
const arrived = async fake => { for (let i = 0; i < 160 && !fake.count; i++) await new Promise(r => setTimeout(r, 50)); assert.strictEqual(fake.count, 1); };
const round = (test, name, make, run) => test('ai send: ' + name, async () => {
  const fake = await make();
  try { await run(fake); } finally { await fake.close(); }
});

async function openPair({ page, app, log }, excludeFirstTable = false) {
  page.setDefaultTimeout(8000);
  for (const doc of ['A', 'B']) {
    const file = path.join(path.dirname(log), `${doc}.erm`), fixture = model();
    for (const e of fixture.e) {
      Object.assign(e, { x: 0, y: 0, n: `${doc}_${e.n}` });
      Object.assign(e.a[0], { t: 'INT', n: `${doc}_${e.a[0].n}` });
    }
    fs.writeFileSync(file, JSON.stringify({ ...fixture, name: doc, target: 'postgres' }));
    await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
    await page.evaluate(() => CMDS.open()); await until(page, f => cur === f, file);
    if (excludeFirstTable) assert.deepStrictEqual(await page.evaluate(() => api.ai.exclusions(curDoc.id, 't1')), { ids: ['t1'] });
  }
}

module.exports = test => {
  for (const stream of [false, true]) round(test, `${stream ? 'stream: ' : ''}cancelling a partial answer preserves the other chat (E9/L4)`, createProvider, async fake => {
    const s = await start(fake), { page } = s;
    try {
      await openPair(s);
      const chat = page.locator('#ai-chat'), click = name => chat.getByRole('button', { name, exact: true }).click();
      const open = async doc => {
        await page.locator('#doctabs [role=tab]').filter({ hasText: `${doc}.erm` }).locator('.dtl').click();
        await page.evaluate(() => CMDS.askAssistant());
        await require('../helpers').chooseLocal(chat, 'synthetic-model');
      };
      const card = chat.getByRole('heading', { name: 'Check before sending' });
      const preview = await trackAiPreviews(s.app);
      const send = async (question, reply) => {
        const index = fake.count;
        await chat.getByLabel('Question').fill(question);
        await click('Send');
        if (reply) await chat.getByText(reply, { exact: true }).waitFor();
        else await chat.getByRole('button', { name: 'Stop' }).waitFor();
        const { result: { body } } = await preview();
        if (reply) {
          assert.equal(fake.count, index + 1);
          assert.equal(await card.count(), 0);
          assert.deepStrictEqual(fake.requests[index].body, Buffer.from(body));
        }
        assert.ok(body.includes(question));
        return body;
      };
      const maple = 'List Maple tables.', reply = 'Maple has two tables.';
      const paused = Promise.withResolvers();
      fake.script(answer(reply), { kind: stream ? 'stream' : 'split', first: 'Orchid prefix', last: ' GardenId', paused: paused.resolve },
        answer('Maple keys.'), answer('Cedar keys.'));
      await open('B');
      await send(maple, reply);
      await click('Collapse');
      await open('A');
      // The same dialog renders both chats. Remember even a transient leak across switches.
      const watch = await chat.evaluateHandle((panel, streaming) => {
        const original = curDoc.id;
        let leaked = false;
        const observer = new MutationObserver(() => {
          if (/GardenId/.test(panel.textContent) || ((!streaming || curDoc.id !== original) && panel.textContent.includes('Orchid prefix'))) leaked = true;
        });
        observer.observe(panel, { subtree: true, childList: true, characterData: true });
        return () => { observer.disconnect(); return leaked; };
      }, stream);
      await send('List Orchid tables.');
      const finish = await paused.promise;
      await chat.getByText(stream ? 'Orchid prefix' : 'Waiting for synthetic-model…', { exact: true }).waitFor();
      await click('Stop');
      await chat.getByText(stream ? 'Stopped' : /Stopped\. The request may already have reached the provider/).waitFor();
      const forbidden = stream ? /GardenId|Maple/ : /Orchid prefix|GardenId|Maple/;
      assert.doesNotMatch(await chat.innerText(), forbidden);
      await click('Collapse');

      await open('B');
      finish(); // Release A's final bytes with B active.
      await chat.getByText(`You: ${maple}`, { exact: true }).waitFor();
      await chat.getByText(reply, { exact: true }).waitFor();
      const b = await send('List Maple keys.', 'Maple keys.');
      assert.doesNotMatch(b, /Orchid|GardenId|A_Table_/);
      assert.deepStrictEqual(JSON.parse(b).messages.slice(1, -1), [
        { role: 'user', content: maple }, { role: 'assistant', content: reply },
      ]);
      assert.doesNotMatch(await chat.innerText(), /Orchid|GardenId/);
      await click('Collapse');
      await open('A');
      if (stream) await chat.getByText('Orchid prefix', { exact: true }).waitFor();
      assert.doesNotMatch(await chat.innerText(), forbidden);
      const a = await send('List Cedar keys.', 'Cedar keys.');
      assert.doesNotMatch(a, /Orchid|GardenId|Maple|B_Table_/);
      assert.deepStrictEqual(JSON.parse(a).messages.map(m => m.role), ['system', 'user']);
      assert.doesNotMatch(await chat.innerText(), forbidden);
      assert.equal(await watch.evaluate(stop => stop()), false, 'discarded text appeared in chat');
      assert.equal(fake.count, 4);
      console.log('E9/L4: cancelled A after prefix, released suffix in B. Neither chat nor follow-up contained discarded text. B retained its Maple turn, A started fresh; both requests matched preview bytes.');
    } finally { await s.app.close(); }
  });

  round(test, 'excluding a table drops only its document history (E5/L4)', createProvider, async fake => {
    const s = await start(fake), { page } = s;
    try {
      await openPair(s);
      const chat = page.locator('#ai-chat'), click = name => chat.getByRole('button', { name, exact: true }).click();
      const questions = ['List the Orchid tables.', 'List the Maple tables.', 'List remaining Cedar tables.', 'List Birch keys.'];
      const trackPreview = await trackAiPreviews(s.app), card = chat.getByRole('heading', { name: 'Check before sending' });
      const replies = ['Orchid includes A_Table_t1.', 'Maple includes B_Table_t1.', 'Cedar reply.', 'Birch reply.'];
      fake.script(...replies.map(answer));
      for (const [i, doc] of ['A', 'B', 'A', 'B'].entries()) {
        await page.locator('#doctabs [role=tab]').filter({ hasText: `${doc}.erm` }).locator('.dtl').click();
        await page.evaluate(() => CMDS.askAssistant());
        await require('../helpers').chooseLocal(chat, 'synthetic-model');
        if (i === 2) await page.evaluate(() => api.ai.exclusions(curDoc.id, 't1'));
        await chat.getByLabel('Question').fill(questions[i]);
        await click('Send');
        await chat.getByText(replies[i], { exact: true }).waitFor();
        assert.equal(await card.count(), 0);
        const preview = (await trackPreview()).result.body;
        assert.ok(preview.includes(questions[i]) && preview.includes(`${doc}_Table_t2`));
        if (i < 2) assert.ok(preview.includes(`${doc}_Table_t1`));
        if (i === 2) {
          await chat.getByRole('status').filter({ hasText: 'Conversation restarted: what may be sent changed.' }).waitFor();
          assert.doesNotMatch(preview, /A_Table_t1|A_col_t1|Orchid|Maple|B_Table_|B_col_/);
          assert.deepStrictEqual(JSON.parse(preview).messages.map(m => m.role), ['system', 'user']);
        }
        if (i === 3) {
          assert.doesNotMatch(preview, /Orchid|Cedar|A_Table_|A_col_/);
          assert.deepStrictEqual(JSON.parse(preview).messages.slice(1, -1), [
            { role: 'user', content: questions[1] }, { role: 'assistant', content: replies[1] },
          ]);
        }
        assert.equal(fake.count, i + 1);
        assert.deepStrictEqual(fake.requests[i].body, Buffer.from(preview));
        await click('Collapse');
      }
      assert.deepStrictEqual(s.rows().filter(r => r.event === 'history_dropped').map(r => r.reason), ['excluded_changed']);
      console.log('E5/L4: A reported restart, omitted t1 and both old turns; B retained only Maple. All four requests matched preview bytes.');
    } finally { await s.app.close(); }
  });

  round(test, 'share once stays in its document across matching IDs (T-7a)', createProvider, async fake => {
    const s = await start(fake), { page } = s;
    try {
      await openPair(s, true);
      const chat = page.locator('#ai-chat'), click = name => chat.getByRole('button', { name, exact: true }).click();
      const replies = ['Shared A_Table_t1 and A_col_t1.', 'Second reply.', 'Follow-up reply.'];
      const trackPreview = await trackAiPreviews(s.app), card = chat.getByRole('heading', { name: 'Check before sending' });
      fake.script(...replies.map(answer));
      for (const [i, doc] of ['A', 'B', 'A'].entries()) {
        await page.locator('#doctabs [role=tab]').filter({ hasText: `${doc}.erm` }).locator('.dtl').click();
        await page.evaluate(() => CMDS.askAssistant());
        await require('../helpers').chooseLocal(chat, 'synthetic-model');
        await chat.getByLabel('Question').fill(`List the tables for turn ${i + 1}.`);
        await trackPreview(i === 0 ? { shareOnce: 't1' } : {});
        await click('Send');
        if (!i) await card.waitFor();
        else await chat.getByText(replies[i], { exact: true }).waitFor();
        const preview = (await trackPreview()).result.body;
        assert.ok(preview.includes(`${doc}_Table_t2`));
        assert.doesNotMatch(preview, /B_Table_t1|B_col_t1/);
        const mark = chat.getByText(/^Included for this request only:/);
        if (i === 0) {
          assert.match(preview, /A_Table_t1/); assert.match(preview, /A_col_t1/);
          assert.equal(await mark.innerText(), 'Included for this request only: A_Table_t1 (structure only).');
        } else {
          assert.doesNotMatch(preview, /A_Table_t1|A_col_t1/);
          assert.equal(await mark.isVisible(), false);
        }
        if (!i) {
          assert.equal(fake.count, 0);
          await click('Send'); await chat.getByText(replies[i], { exact: true }).waitFor();
        }
        assert.equal(fake.count, i + 1);
        assert.deepStrictEqual(fake.requests[i].body, Buffer.from(preview));
        await click('Collapse');
      }
      const counts = s.rows().filter(r => r.event === 'send').map(r => r.n_overridden);
      assert.deepStrictEqual(counts, [1, 0, 0]);
      console.log('T-7a matching IDs: A marked and shared only A_t1; B and returning A withheld both t1 tables and columns; all requests matched previews; overrides', counts);
    } finally { await s.app.close(); }
  });

  round(test, 'share once marks the preview, requires consent, and expires with its history after Compare (T-7a)', createProvider, async fake => {
    const s = await start(fake), { page } = s;
    try {
      const file = path.join(path.dirname(s.log), 'share-once.erm');
      const source = path.join(path.dirname(s.log), 'share-source.erm');
      const fixture = { ...model(true), target: 'postgres' };
      const compared = table('t3', { sec: { cls: 'restricted' } });
      for (const e of [...fixture.e, compared]) {
        Object.assign(e, { x: 0, y: 0 }); e.a[0].t = 'INT';
      }
      fs.writeFileSync(file, JSON.stringify(fixture));
      fs.writeFileSync(source, JSON.stringify({ ...fixture, e: [...fixture.e, compared] }));
      await stub(s.app, 'showOpenDialog', { canceled: false, filePaths: [file] });
      await page.evaluate(() => CMDS.open()); await until(page, f => cur === f, file);
      assert.deepEqual(await page.evaluate(() => M.e.map(e => e.n)), ['Table_t1', 'Table_t2']);
      await page.selectOption('#viewmode', 'logical'); await until(page, () => VIEW === 'logical');
      await page.evaluate(() => CMDS.compare()); await page.check('#cw-body input[value=file]');
      await stub(s.app, 'showOpenDialog', { canceled: false, filePaths: [source] });
      const next = () => page.click('#cw-next');
      await next(); await page.locator('#cw-body input[name=cw-model]').first().check();
      await next(); await next(); await next(); await until(page, () => cw.page === 'results');
      await page.selectOption('#cw-setall', 'toCurrent');
      await stub(s.app, 'showMessageBox', { response: 0 });
      await page.click('#cw-finish'); await page.locator('#cw').waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(n => M.e.find(e => e.n === n)?.aiUnknown, compared.n), true);
      const save = async () => assert.equal(await page.evaluate(() => CMDS.save()), true);
      await save();
      assert.ok(JSON.parse(fs.readFileSync(file)).e.some(e => e.n === compared.n), 'Compare change was saved');
      await stub(s.app, 'showMessageBox', { response: 1 });
      await page.evaluate(() => CMDS.askAssistant());
      const chat = page.locator('#ai-chat'), ask = chat.getByRole('textbox', { name: 'Question' });
      const click = name => chat.getByRole('button', { name, exact: true }).click({ timeout: 2000 });
      await require('../helpers').chooseLocal(chat, 'synthetic-model');
      const preview = await trackAiPreviews(s.app), card = chat.getByRole('heading', { name: 'Check before sending' });
      await page.evaluate(() => api.ai.exclusions(curDoc.id, 't1'));
      const options = path.join(path.dirname(s.log), 'options.json');
      const saved = () => [fs.readFileSync(file), fs.readFileSync(options)];
      const before = saved();
      await ask.fill('List the first set of tables.');
      await preview({ shareOnce: 't1' });
      await click('Send'); await card.waitFor();
      await chat.getByText('Included for this request only: Table_t1 (structure only).', { exact: true }).waitFor();
      const { result: { body: firstPreview, localEndpoint } } = await preview();
      assert.match(firstPreview, /Table_t1/);
      assert.doesNotMatch(firstPreview, /Table_t2|col_t2/);
      const endpoint = `127.0.0.1:${fake.port}`;
      assert.equal(localEndpoint, endpoint);
      assert.doesNotMatch(await chat.innerText(), /bytes, about .* tokens/);
      if (process.env.AI_SHARE_ONCE_SCREENSHOT) await page.screenshot({ path: process.env.AI_SHARE_ONCE_SCREENSHOT });
      await s.app.evaluate(({ dialog }) => {
        dialog.showMessageBox = async (_win, opts) => { globalThis.shareOnceDialog = opts; return { response: opts.cancelId }; };
      });
      await click('Send'); await chat.getByText('Not sent. Nothing left this computer.', { exact: true }).waitFor();
      assert.equal(await chat.getByRole('button', { name: 'What was sent' }).count(), 0);
      const confirmation = await s.app.evaluate(() => globalThis.shareOnceDialog);
      assert.equal(confirmation.defaultId, 0);
      assert.equal(fake.connections.length, 0, 'Cancel never dials the Local server');
      assert.equal(confirmation.message, `Send this request to ${endpoint}?`);
      assert.match(confirmation.detail, /^\d+ bytes go to the local server on this computer:/);
      assert.match(confirmation.detail, /Table_t1.*for this request only/);
      await stub(s.app, 'showMessageBox', { response: 1 });
      await click('Send'); await card.waitFor();
      const first = (await preview()).result.body;
      assert.match(first, /Table_t1/); assert.match(first, /col_t1/);
      assert.doesNotMatch(first, /Table_t[23]|col_t[23]/);
      assert.deepEqual(saved(), before, 'preview does not persist the override');
      fake.script(answer('First synthetic reply: Table_t1'));
      await click('Send'); await chat.getByText('First synthetic reply: Table_t1', { exact: true }).waitFor();
      assert.deepEqual(s.rows().filter(r => r.event === 'send').map(r => r.n_overridden), [1]);
      assert.deepEqual(saved(), before, 'send does not persist the override');
      await preview({});
      await ask.fill('List the second set of tables.'); await click('Send'); await chat.getByText('ok', { exact: true }).waitFor();
      const second = (await preview()).result.body;
      assert.doesNotMatch(second, /Table_t[123]|col_t[123]|first set|First synthetic reply/);
      assert.deepEqual(JSON.parse(second).messages.map(m => m.role), ['system', 'user']);
      assert.equal(await chat.getByText('First synthetic reply: Table_t1', { exact: true }).count(), 0);
      await chat.getByRole('status').filter({ hasText: 'Conversation restarted: what may be sent changed.' }).waitFor();
      assert.deepEqual(fake.requests.map(r => r.body), [Buffer.from(first), Buffer.from(second)]);
      assert.deepEqual(s.rows().filter(r => r.event === 'send').map(r => r.n_overridden), [1, 0]);
      assert.deepEqual(s.rows().filter(r => r.event === 'history_dropped').map(r => r.reason), ['excluded_changed']);
      await page.evaluate(() => api.ai.exclusions(curDoc.id, 't2'));
      for (const shareOnce of ['t2', 'absent', ['t1']]) {
        const r = await page.evaluate(shareOnce => api.ai.preview({ docId: curDoc.id, model: { ...M, e: M.e.map(({ sec, ...e }) => e) },
          provider: 'local', modelName: 'synthetic-model', mode: 'ask', question: 'List the tables.', shareOnce }), shareOnce);
        assert.ok(r.error && !r.previewId && !r.body);
      }
      assert.equal(fake.connections.length, 2);
      await click('Collapse'); await save();
      assert.deepEqual(saved(), before, 'resaving the compared project does not persist the override');
      console.log('T-7a after Compare: preview marked structure-only sharing; both sends matched preview; overrides [1, 0]; excluded_changed reset with no earlier turn; saved project and options unchanged.');
    } finally { await s.app.close(); }
  });

  round(test, 'a proposed change is reviewed, claimed once, and refused after the model changed', createProvider, async fake => {
    const s = await start(fake), m = { ...model(), target: 'postgres' };
    m.e.forEach(e => { e.x = e.y = 0; e.a[0].t = 'int'; });
    syncFks(m); syncConcepts(m); syncPhysical(m);
    const ask = async () => {
      fake.script(answer(JSON.stringify([{ op: 'renameEntity', e: 'E1', n: 'Renamed' }])));
      return s.send(await s.preview({ model: m, mode: 'propose', namespace: 'logical', question: 'Rename the first table' }));
    };
    const claim = (id, now) => s.page.evaluate(a => api.ai.claim(...a), [s.docId, id, now]);
    const first = await ask();
    assert.strictEqual(first.counts?.Renames, 1, JSON.stringify(first));
    const { model: next } = await claim(first.proposalId, m);
    assert.deepStrictEqual(next, { ...m, e: [{ ...m.e[0], n: 'Renamed', pn: m.e[0].pn || m.e[0].n }, m.e[1]] });
    assert.ok((await claim(first.proposalId, m)).error, 'a claim works once');
    const second = await ask();
    assert.match((await claim(second.proposalId, { ...m, name: 'Edited' })).error, /model changed/);
    assert.ok((await claim(second.proposalId, m)).error);
    assert.strictEqual(fake.count, 2);
    assert.deepStrictEqual(s.rows().map(r => r.event), ['send', 'answer', 'proposal', 'accepted', 'send', 'answer', 'proposal', 'refused_stale']);
    await s.app.close();
  });

  round(test, 'the previewed bytes leave once; request exclusions, host and port are ignored; a changed exclusion restarts', createProvider, async fake => {
    const s = await start(fake);
    const p = await s.preview({ model: model(true), question: 'Größe — 表 \u{1F600}', overrideIds: ['t2'], excludeLaw: false, excludedIds: ['t1'], host: '127.0.0.2', port: 9 });
    assert.match(p.body, /Table_t1/); assert.doesNotMatch(p.body, /Table_t2/);
    assert.strictEqual((await s.send(p)).answer, 'ok');
    assert.deepStrictEqual(await s.acknowledge(p), { ok: true });
    assert.ok((await s.send(p)).error, 'a preview is used once');
    assert.strictEqual(fake.connections.length, 1); assert.strictEqual(fake.count, 1);
    assert.deepStrictEqual(fake.requests[0].body, Buffer.from(p.body));

    fake.script(answer('Second answer'));
    const second = await s.preview({ question: 'Second question' });
    assert.strictEqual((await s.send(second)).answer, 'Second answer');
    assert.deepStrictEqual(await s.acknowledge(second), { ok: true });
    for (let i = 0; i < 2; i++) { // the notice stays until the next answer; the audit row does not repeat
      const next = await s.preview({ model: model(true), question: 'Third question' });
      assert.strictEqual(next.historyDropped, 'excluded_changed');
      assert.doesNotMatch(next.body, /Second question|Second answer|Table_t2/);
    }
    assert.deepStrictEqual(s.rows().map(r => r.event), ['send', 'answer', 'send', 'answer', 'history_dropped']);
    await s.app.close();
  });

  round(test, 'a key typed into a question never reaches the preview, the server or the log, and the reply says so', createProvider, async fake => {
    const s = await start(fake), secret = `sk-proj-${'Synthetic0'.repeat(4)}`;
    const p = await s.preview({ question: `Why is ${secret} refused?` });
    assert.match(p.body, /Why is \[redacted\] refused\?/); assert.match(p.warning, /looked like a key or password/);
    assert.strictEqual((await s.send(p)).answer, 'ok');
    assert.deepStrictEqual(fake.requests[0].body, Buffer.from(p.body));
    assert.ok(!(JSON.stringify(p) + fake.requests[0].body + fs.readFileSync(s.log, 'utf8')).includes(secret));
    assert.strictEqual((await s.preview({ question: 'Which table has the password column?' })).warning, undefined);
    await s.app.close();
  });

  round(test, 'an unknown or closed document and a switched-off assistant are refused; cancel and close stop a send', createProvider, async fake => {
    const s = await start(fake), refused = { error: 'This document is not open.' };
    for (const docId of ['nope', '__proto__', null, 7]) assert.deepStrictEqual(await s.preview({ docId }), refused);
    assert.deepStrictEqual(await s.page.evaluate(() => api.ai.preview()), refused);
    const p = await s.preview();
    assert.match((await s.page.evaluate(([d, v]) => api.ai.send(d, v), [s.docId, p.previewId])).error, /Use Send/);
    assert.deepStrictEqual(await s.send(p, 'nope'), refused);
    assert.ok((await s.preview({ question: '' })).error, 'an empty question');
    assert.strictEqual(fake.connections.length, 0);

    for (const stop of ['cancel', 'close']) {
      fake.reset(); fake.script(hang());
      const flight = s.send(await s.preview());
      await arrived(fake);
      await s.page.evaluate(([how, id]) => how === 'cancel' ? api.ai.cancel(id) : api.docClosed({ id }), [stop, s.docId]);
      assert.deepStrictEqual(await flight, { error: 'Cancelled.' }, stop);
    }
    assert.deepStrictEqual(await s.preview(), refused, 'closed');
    await s.page.evaluate(id => api.setDirty({ id, dirty: false, path: null, dir: null }), s.docId);
    const fresh = await s.preview();
    assert.ok(fresh.previewId);
    assert.deepStrictEqual(await s.page.evaluate(() => api.ai.turnOff()), { ok: true });
    assert.deepStrictEqual(await s.send(fresh), { error: 'off' });
    assert.deepStrictEqual(await s.preview(), { error: 'off' });
    assert.strictEqual(fake.count, 1);
    await s.app.close();
  });

  for (const [name, before] of [['missing', ud => fs.writeFileSync(path.join(ud, 'ai-audit.salt'), 'x')], ['failing', ud => fs.mkdirSync(path.join(ud, 'ai-audit.jsonl'))]]) {
    round(test, `a ${name} audit gives zero connections`, createProvider, async fake => {
      const s = await start(fake, { before });
      assert.match((await s.send(await s.preview())).error, /log cannot be written/);
      assert.strictEqual(fake.connections.length, 0);
      await s.app.close();
    });
  }

  for (const [width, height] of [[1280, 800], [800, 600]]) round(test, `OpenAI Region after Undo at ${width}x${height}`, () => createTlsProvider('trusted'), async fake => {
    const { app, page, rows } = await start(fake, { provider: 'openai' }), modelName = 'gpt-4.1-mini';
    try {
      await app.evaluate(({ BrowserWindow }, { port, ca, width, height }) => {
        const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setMinimumSize(width, height); win.setContentSize(width, height);
        process.getBuiltinModule('node:os').networkInterfaces = () => ({ fixture: [{ internal: false }] });
        const dns = process.getBuiltinModule('node:dns/promises'), https = process.getBuiltinModule('node:https'), request = https.request;
        dns.lookup = async () => [{ address: '93.184.216.34', family: 4 }];
        https.request = o => {
          if (o.hostname !== 'api.openai.com' || !['/v1/models', '/v1/chat/completions'].includes(o.path)) throw new Error('Unexpected Cloud destination');
          return request({ ...o, lookup: undefined, hostname: '127.0.0.1', servername: 'localhost', port, ca });
        };
      }, { port: fake.port, ca: String(fake.ca), width, height });
      assert.deepStrictEqual(await page.evaluate(k => api.ai.setKey('openai', k), KEY), { ok: true });
      await page.evaluate(() => {
        M.e.push({ id: 't1', n: 'Sales Order', a: [{ id: 'c1', n: 'order_id', t: 'INT', pk: true }], x: 40, y: 40 }); commit();
      });
      const snapshot = () => page.evaluate(() => [snap(), hi, hist.slice()]);
      const before = await snapshot();
      const chat = page.locator('#ai-chat'), question = chat.getByLabel('Question'), review = page.locator('#ai-review');
      fake.script(status(200, { data: [{ id: modelName }] }));
      await page.evaluate(() => CMDS.askAssistant());
      await chat.getByLabel('Model', { exact: true }).locator(`option[value="${modelName}"]`).waitFor({ state: 'attached', timeout: 5000 });
      const preview = await trackAiPreviews(app);
      const send = async (text, twice = false) => {
        await question.fill(text); await question.press('Enter');
        if (twice) await question.press('Enter');
      };
      const reply = text => status(200, { choices: [{ message: { content: text } }] });
      const ops = (n, key) => [{ op: 'addEntity', ref: 'new_table', n }, { op: 'addAttr', ref: 'new_key', e: 'new_table', n: key, t: 'BIGINT', pk: true }];
      const ghost = 'Create logical Ghost with ghost_id BIGINT PK. Sales Order receives a nullable ghost_id FK.';
      fake.script(reply(ghost)); await send('How should I model Ghost?'); await chat.getByText(ghost).waitFor();
      const structured = body => JSON.parse(body).response_format?.type === 'json_object';
      fake.script(({ body }) => {
        const operations = [...ops('Ghost', 'ghost_id'), { op: 'addRel', p: 'new_table', c: 'E1', opt: true }];
        return reply(JSON.stringify(structured(body) ? { operations } : operations));
      });
      await send('Apply this recommendation please');
      await review.getByRole('button', { name: 'Accept all (one undo step)' }).click();
      await chat.getByText('Proposed changes: applied.').waitFor();
      assert.deepStrictEqual(await page.evaluate(() => [M.e.at(-1).n, M.r[0].opt, hi]), ['Ghost', true, before[1] + 1]);
      await page.locator('#qat').getByRole('button', { name: 'Undo' }).click();
      const undone = await snapshot(), withoutSeq = ([snap, cursor]) => [{ ...JSON.parse(snap), seq: 0 }, cursor];
      assert.deepStrictEqual(withoutSeq(undone), withoutSeq(before));

      const region = 'Add a Region entity with region_id BIGINT primary key only. No other changes.';
      const reviewRegion = async (text, count) => {
        fake.script(({ body }) => reply(structured(body) ? JSON.stringify({ operations: ops('Region', 'region_id') }) : 'I recommend adding Region.'));
        await send(text);
        const reject = review.getByRole('button', { name: 'Reject' });
        await reject.or(chat.getByText(/reply was not usable as a change/)).first().waitFor();
        assert.ok(await reject.isVisible(), await chat.getByRole('status').allTextContents());
        assert.match(await review.innerText(), /Region[\s\S]*region_id[\s\S]*type: BIGINT[\s\S]*primary key: true/);
        assert.strictEqual(fake.count, count);
        const { result: { body } } = await preview();
        assert.deepStrictEqual(fake.requests.at(-1).body, Buffer.from(body));
        assert.ok(JSON.parse(body).messages.some(m => m.role === 'assistant' && m.content === ghost));
        assert.deepStrictEqual(await snapshot(), undone);
        await reject.click(); await chat.getByText('Rejected. Your model has not changed.', { exact: true }).waitFor();
        assert.deepStrictEqual(await snapshot(), undone);
      };
      await reviewRegion(region, 4);
      for (const [i, bad] of ['{"operations":[', JSON.stringify({ operations: [ops('Invalid', 'id')[0], { ...ops('Invalid', 'id')[1], unexpected: true }] })].entries()) {
        fake.script(reply(bad)); await send(`Add Invalid table ${i} with an integer key`, true);
        await chat.getByText(i ? /proposed change was refused/ : /reply was not usable as a change/).waitFor();
        assert.ok(await review.isHidden());
        assert.deepStrictEqual(await snapshot(), undone);
        assert.strictEqual(fake.count, 5 + i);
      }
      await reviewRegion('Create Region with only its region_id BIGINT primary key.', 7);
      assert.deepStrictEqual(rows().filter(r => ['accepted', 'rejected'].includes(r.event)).map(r => r.event), ['accepted', 'rejected', 'rejected']);
    } finally { await app.close(); }
  });

  round(test, 'T-29: a mocked OpenRouter answer is redacted and shown despite an audit failure', () => createTlsProvider('trusted'), async fake => {
    const s = await start(fake, { provider: 'openrouter' }), modelName = 'fixture/assistant:free';
    // Only the destination changes; ai-transport.js still uses a real verified TLS socket.
    await s.app.evaluate((_, { port, ca }) => {
      const dns = process.getBuiltinModule('node:dns/promises'), https = process.getBuiltinModule('node:https'), request = https.request;
      dns.lookup = async () => [{ address: '93.184.216.34', family: 4 }];
      https.request = o => {
        if (o.hostname !== 'openrouter.ai' || !['/api/v1/models/user', '/api/v1/chat/completions'].includes(o.path)) throw new Error('Unexpected Cloud destination');
        return request({ ...o, lookup: undefined, hostname: '127.0.0.1', servername: 'localhost', port, ca });
      };
    }, { port: fake.port, ca: String(fake.ca) });
    assert.deepStrictEqual(await s.page.evaluate(k => api.ai.setKey('openrouter', k), KEY), { ok: true });
    fake.script(status(200, { data: [{ id: modelName, architecture: { input_modalities: ['text'], output_modalities: ['text'] } }] }));
    const { catalogId, models } = await s.page.evaluate(() => api.ai.hostedModels('openrouter'));
    assert.deepStrictEqual(models, [{ id: modelName, name: modelName }]);
    assert.deepStrictEqual(fake.requests.map(({ method, url, body }) => [method, url, body.length]), [['GET', '/api/v1/models/user', 0]]);
    const discoveryConnections = fake.connections.length;
    fake.reset();
    assert.deepStrictEqual(await s.preview({ modelName }), { error: 'Model list changed. Choose the provider and model again.' });
    const preview = async extra => {
      const p = await s.preview({ modelName, catalogId, ...extra });
      assert.ok(p.previewId, p.error);
      return p;
    };
    assert.match((await s.send(await preview())).error, /Use Send/);
    assert.strictEqual(fake.connections.length, discoveryConnections);
    assert.strictEqual(fake.count, 0);
    const capture = await trackAiPreviews(s.app), chat = s.page.locator('#ai-chat');
    const optionsFile = path.join(path.dirname(s.log), 'options.json');
    const saved = JSON.parse(fs.readFileSync(optionsFile, 'utf8'));
    saved['ai.terms'].openrouter.version = 1;
    fs.writeFileSync(optionsFile, JSON.stringify(saved));
    const state = await s.app.evaluateHandle(({ ipcMain, dialog }) => {
      const channel = 'ai:hostedModels', handler = ipcMain._invokeHandlers.get(channel);
      const state = { catalogs: [], dialogs: [] };
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, (event, provider) => {
        if (provider) state.catalogs.push(provider);
        return handler(event, provider);
      });
      dialog.showMessageBox = async (_win, options) => {
        state.dialogs.push(options);
        return { response: state.dialogs.length === 1 ? options.cancelId : options.buttons.indexOf('Accept') };
      };
      return state;
    });
    fake.script(status(200, { data: [{ id: modelName, architecture: { input_modalities: ['text'], output_modalities: ['text'] } }] }));
    await s.page.evaluate(() => CMDS.askAssistant());
    const changed = chat.getByText('OpenRouter’s data terms changed.', { exact: true });
    const reviewTerms = chat.getByRole('button', { name: 'Review terms', exact: true });
    await changed.waitFor({ timeout: 4000 });
    assert.deepStrictEqual(await state.jsonValue(), { catalogs: [], dialogs: [] });
    assert.ok(await chat.locator('#ai-compose-send').isDisabled());
    await reviewTerms.click();
    await changed.waitFor();
    await reviewTerms.waitFor();
    const cancelled = await state.jsonValue();
    assert.deepStrictEqual(cancelled.catalogs, []);
    assert.strictEqual(cancelled.dialogs.length, 1);
    assert.deepStrictEqual(cancelled.dialogs[0].buttons, ['Cancel', 'Accept']);
    assert.strictEqual(cancelled.dialogs[0].message, 'Accept the data terms for openrouter?');
    assert.ok(cancelled.dialogs[0].detail.includes(require('../../ai-providers').OPENROUTER_ROUTING_NOTICE));
    assert.strictEqual((await s.page.evaluate(() => api.optionsGet()))['ai.terms'].openrouter.version, 1);
    assert.ok(await chat.locator('#ai-compose-send').isDisabled());
    await reviewTerms.click();
    await require('../helpers').chooseHosted(chat, modelName);
    await changed.waitFor({ state: 'hidden' });
    await reviewTerms.waitFor({ state: 'hidden' });
    assert.strictEqual((await s.page.evaluate(() => api.optionsGet()))['ai.terms'].openrouter.version, 2);
    assert.deepStrictEqual((await state.jsonValue()).catalogs, ['openrouter']);
    assert.deepStrictEqual(fake.requests.map(({ method, url }) => [method, url]), [['GET', '/api/v1/models/user']]);
    assert.ok(await chat.locator('#ai-compose-send').isEnabled());
    fake.reset();
    await s.page.evaluate(() => { M.e.push({ id: 'orders', n: 'Orders', x: 0, y: 0, a: [], d: 'Sales orders', dtyp: descMark('Sales orders') }); commit(); });
    const send = chat.getByRole('button', { name: 'Send', exact: true });
    await chat.getByLabel('Question').fill('First question'); await capture({ descriptions: true });
    await s.app.evaluate(({ dialog }) => { dialog.showMessageBox = async (_w, o) => o.message.startsWith('Send this request') ? (process.disclosure = o, { response: o.cancelId }) : { response: 1 }; });
    await send.click(); await chat.getByRole('heading', { name: 'Check before sending' }).waitFor(); await send.click();
    await chat.getByText('Not sent. Nothing left this computer.').waitFor(); await capture({});
    assert.equal(fake.count, 0);
    const disclosure = await s.app.evaluate(() => process.disclosure.detail);
    assert.match(disclosure, /This leaves your computer:[\s\S]+1 description/);
    assert.ok(disclosure.includes(require('../../ai-providers').OPENROUTER_ROUTING_NOTICE));
    fake.script(echoKeyInBody()); fake.pause();
    await send.click();
    await arrived(fake);
    assert.deepStrictEqual(s.rows().map(r => r.event), ['send']);
    assert.strictEqual(s.rows()[0].provider, 'openrouter');
    assert.strictEqual(fake.requests[0].headers.authorization, `Bearer ${KEY}`);
    assert.strictEqual(JSON.parse(fake.requests[0].body).model, modelName);
    fs.rmSync(s.log); fs.mkdirSync(s.log);
    fake.resume();
    await chat.getByText('you sent key [redacted]', { exact: true }).waitFor();
    await chat.getByText(/log could not be updated/).waitFor();
    assert.deepStrictEqual(fake.requests[0].body, Buffer.from((await capture()).result.body));
    await s.app.close();
  });
};
