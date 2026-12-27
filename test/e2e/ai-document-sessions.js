const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');
const { createAudit } = require('../../ai-audit');

module.exports = test => {
  test('ai history: L4 separate document sessions isolate history and E17 Turn off stops both (double Send)', async () => {
    const ud = tmp(), files = ['first.erm', 'second.erm'];
    const projects = ['T27_Orchid_Project', 'T27_Maple_Project'];
    const models = ['synthetic-orchid', 'synthetic-maple'];
    const markers = ['T27_ORCHID_QUESTION', 'T27_MAPLE_QUESTION'];
    const questions = [`What tables are in the model? ${markers[0]}`, `What columns are in the model? ${markers[1]}`];
    const answers = ['Orchid reply from the local fixture.', 'Maple reply from the local fixture.'];
    const followUp = 'What are the primary keys? Maple follow-up.', followUpAnswer = 'Maple follow-up reply.';
    const names = ['FixtureOrchard', 'FixtureHarbor'], renamed = 'FixtureMeadow';
    const editedQuestion = 'Describe the edited model. Cedar follow-up.', editedAnswer = 'Cedar follow-up reply.';
    // Same IDs and sharing policy; distinct names reveal a catalog from the wrong tab.
    for (const [i, file] of files.entries()) fs.writeFileSync(path.join(ud, file), JSON.stringify({ name: projects[i], target: 'postgres', r: [],
      e: [{ id: 't1', n: names[i], x: 0, y: 0, a: [{ id: 'c1', n: 'FixtureKey', t: 'INT', pk: true }] }] }));
    const fake = await createProvider();
    let app;
    try {
      const fresh = 'What tables are in the reopened model? Cedar question.', freshAnswer = 'Cedar reply.';
      fake.script(...[...answers, freshAnswer, editedAnswer, followUpAnswer].map(answer));
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port, 'ai.localModel': 'synthetic-model' }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      const openChat = async () => { await page.keyboard.press('F1'); await page.click('#ai-ask'); };
      const send = async (question, reply, model, { shot, doubleSend = false, direct = false } = {}) => {
        const connections = fake.connections.length, count = fake.count;
        await chat.getByLabel('Model name').fill(model);
        await chat.getByLabel('Question').fill(question);
        const card = chat.getByRole('heading', { name: 'Check before sending' }), exact = chat.getByLabel('Exact request');
        assert.equal(await card.isVisible(), false, 'no card before asking');
        const readExact = async () => {
          await chat.getByText('Details', { exact: true }).click();
          await exact.waitFor();
          const text = await exact.textContent();
          assert.ok(text.includes(question), 'full request includes the question');
          return text;
        };
        let preview;
        if (!direct) {
          await button('Send').click();
          await card.waitFor();
          preview = await readExact();
          assert.equal(fake.connections.length, connections, 'preview opens no provider connection');
          assert.equal(fake.count, count, 'preview sends nothing to the provider');
          if (shot && process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, shot) });
        }
        const replyText = chat.getByText(reply, { exact: true });
        if (doubleSend) {
          fake.pause();
          await button('Send').dblclick();
          for (let i = 0; i < 160 && !fake.requests[count]?.body; i++) await page.waitForTimeout(50);
          assert.equal(fake.count, count + 1, 'double Send makes one request while the provider is paused');
          if (preview) assert.deepEqual(fake.requests[count].body, Buffer.from(preview));
          assert.equal(fake.requests[count].behaviour, null, 'provider has not started its reply');
          assert.equal(await replyText.count(), 0, 'no new answer while the reply is held');
          assert.equal(await button('Send').and(chat.locator('button:disabled')).count(), 1, 'Send stays visible and disabled while waiting');
          fake.resume();
        } else await button('Send').click();
        await replyText.waitFor();
        await button('Send').waitFor();
        assert.equal(await card.isVisible(), false);
        if (direct) { await button('What was sent').click(); preview = await readExact(); }
        if (doubleSend) {
          assert.equal(await chat.getByText(`You: ${question}`, { exact: true }).count(), 1, 'A renders one question');
          assert.equal(await replyText.count(), 1, 'A renders one answer');
        }
        assert.equal(fake.count, count + 1);
        assert.deepEqual(fake.requests[count].body, Buffer.from(preview));
        assert.equal(JSON.parse(fake.requests[count].body).model, model);
        return fake.requests[count].body.toString('utf8');
      };
      const catalog = wire => {
        const text = JSON.parse(wire).messages.at(-1).content.match(/<untrusted_data>\n(.*)\n<\/untrusted_data>/)?.[1];
        assert.ok(text, 'current user message includes a model catalog');
        return text;
      };
      const tabs = page.locator('#doctabs').getByRole('tab');
      const switchTo = async file => {
        const tab = tabs.filter({ hasText: file });
        await tab.locator('.dtl').click();
        assert.equal(await tab.getAttribute('aria-selected'), 'true');
      };
      const pending = new Map();
      const stage = async file => {
        const request = await page.evaluate(() => ({ docId: curDoc.id, model: JSON.parse(snap()),
          provider: 'local', modelName: 'synthetic-model', mode: 'ask', question: 'What are the primary keys?' }));
        const { previewId } = await page.evaluate(r => api.ai.preview(r), request);
        assert.ok(previewId, `${file} can preview a request before Turn off`);
        pending.set(file, { request, previewId });
      };
      const openFile = async file => {
        const fullPath = path.join(ud, file);
        await stub(app, 'showOpenDialog', { canceled: false, filePaths: [fullPath] });
        await cmd(page, 'open'); await until(page, f => cur === f, fullPath);
      };
      for (const file of files) await openFile(file);
      assert.equal(await tabs.count(), 2);
      const initial = [];
      for (const [i, file] of files.entries()) {
        await switchTo(file);
        assert.equal(await page.evaluate(() => M.name), projects[i]);
        assert.deepEqual(await page.evaluate(() => [M.e[0].id, M.e[0].a[0].id, M.e[0].n]), ['t1', 'c1', names[i]]);
        await openChat();
        const wire = await send(questions[i], answers[i], models[i], { shot: i === 1 ? 't21-second-document-preview.png' : null });
        initial.push(catalog(wire));
        assert.ok(initial[i].includes(names[i]) && !wire.includes(names[1 - i]));
        await button('Collapse').click();
      }
      console.log('T-21: both documents open; after A sent, B showed the full preview with no new connection, then sent the exact bytes on confirmation');

      for (const [i, file] of files.entries()) {
        await switchTo(file);
        await openChat();
        await button('What was sent').click();
        assert.equal(await chat.getByLabel('Exact request').textContent(), fake.requests[i].body.toString());
        await button('What was sent').click();
        const shown = await chat.innerText();
        for (const own of [questions[i], answers[i]]) assert.ok(shown.includes(own), `${file} retains ${own}`);
        for (const other of [questions[1 - i], answers[1 - i]]) assert.ok(!shown.includes(other), `${file} must not display ${other}`);
        console.log(`L4 ${file}: its own question and answer are visible; neither foreign marker is visible`);
        if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, `l4-${file}.png`) });
        await button('Collapse').click();
      }

      assert.equal(fake.count, 2, 'switching documents did not send another request');
      await switchTo(files[0]);
      const oldId = await page.evaluate(() => curDoc.id);
      await cmd(page, 'closeModel');
      await until(page, id => !docs.some(d => d.id === id), oldId);
      await openFile(files[0]);
      assert.notEqual(await page.evaluate(() => curDoc.id), oldId, 'same file reopened as a new document');
      await openChat();
      const reopened = await send(fresh, freshAnswer, models[0], { shot: 'l4-reopened-preview.png' });
      for (const old of [...questions, ...answers]) assert.ok(!reopened.includes(old), `reopened A must not send ${old}`);
      console.log('L4 reopened first.erm: first request matches preview and excludes both completed turns');
      assert.equal(catalog(reopened), initial[0]);
      await button('Collapse').click();

      await page.selectOption('#viewmode', 'logical');
      await until(page, () => VIEW === 'logical');
      await page.evaluate(() => openEe('t1'));
      await page.fill('#ee [data-p=n]', renamed);
      await page.click('#ee-ok');
      await page.locator('#ee').waitFor({ state: 'hidden' });
      assert.deepEqual(await page.evaluate(() => [M.e[0].id, M.e[0].n]), ['t1', renamed]);
      await openChat();
      const edited = await send(editedQuestion, editedAnswer, models[0], { doubleSend: true });
      assert.ok(catalog(edited).includes(renamed), 'A follow-up catalog contains the committed name');
      for (const marker of [names[0], names[1], questions[1], answers[1]]) {
        assert.ok(!edited.includes(marker), `A follow-up must not send ${marker}`);
      }
      for (const marker of [fresh, freshAnswer]) assert.ok(edited.includes(marker), `A follow-up retains ${marker}`);
      console.log('L4 double Send A: one exact request with the fake paused, one question and one answer after release, no B context');
      console.log(`T-14/L4 A: wire matches preview; ${renamed} replaces ${names[0]}; no B markers`);
      await stage(files[0]);
      await button('Collapse').click();

      await switchTo(files[1]);
      await openChat();
      const shown = await chat.innerText();
      for (const marker of [questions[1], answers[1]]) assert.ok(shown.includes(marker), `B still displays ${marker}`);
      for (const marker of [editedQuestion, editedAnswer]) assert.ok(!shown.includes(marker), `B must not display ${marker}`);
      // B's scope is unchanged, so one press sends.
      const wire = await send(followUp, followUpAnswer, models[1], { direct: true });
      assert.equal(fake.count, 5);
      assert.equal(catalog(wire), initial[1], 'B catalog is byte-identical after the edit in A');
      for (const own of [questions[1], answers[1], followUp]) assert.ok(wire.includes(own), `second document wire retains ${own}`);
      for (const other of [names[0], renamed, questions[0], answers[0], fresh, freshAnswer, editedQuestion, editedAnswer]) {
        assert.ok(!wire.includes(other), `B follow-up must not send ${other}`);
      }
      console.log('T-14/L4 B: wire matches preview; catalog unchanged byte-for-byte; Maple turn retained with no A markers');
      console.log('L4 double Send B: follow-up rendered in B and sent its own previous turn, with neither A question nor A answer');

      await stage(files[1]);
      assert.notEqual(pending.get(files[0]).request.docId, pending.get(files[1]).request.docId);
      const traffic = () => [fake.connections.length, fake.count];
      const beforeOff = traffic();
      assert.ok(beforeOff[0] > 0, 'the fake observed a connection for the successful sends');
      await button('Help').click(); await page.click('#ai-open');
      const setup = page.locator('#ai-dlg');
      assert.equal(await chat.isVisible(), true, 'B has an active chat before Turn off');
      await setup.getByRole('button', { name: 'Turn off', exact: true }).click();
      await setup.getByText('AI Assistant is off.').waitFor();
      await setup.getByRole('button', { name: 'Close', exact: true }).click();
      for (const [i, file] of [files[1], ...files, files[0]].entries()) {
        if (i > 0) await switchTo(file);
        assert.equal(await chat.isVisible(), false, `${file} must not restore an active chat`);
        assert.equal(await button('Send').isVisible(), false, `${file} has no visible Send`);
        assert.equal(await page.locator('#ai-chat-reopen').isVisible(), false, `${file} has no collapsed chat to restore`);
        const { request, previewId } = pending.get(file);
        assert.deepEqual(await page.evaluate(([doc, id]) => api.ai.send(doc, id), [request.docId, previewId]), { error: 'off' });
        assert.deepEqual(await page.evaluate(r => api.ai.preview(r), request), { error: 'off' });
        assert.deepEqual(traffic(), beforeOff, `${file} must not add a provider connection or request`);
      }
      if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, 'e17-returned-to-first-document.png') });
      await page.keyboard.press('F1');
      await page.locator('#ai-open').waitFor();
      assert.equal(await page.locator('#ai-ask').isVisible(), false, 'Help offers setup but no chat entry while off');
      await page.evaluate(() => CMDS.askAssistant());
      assert.equal(await chat.isVisible(), false, 'the chat command cannot open a shell while off');
      assert.equal(await button('Send').isVisible(), false);
      assert.deepEqual(traffic(), beforeOff, 'the refused chat command sends nothing');
      console.log(`E17/L4: Turn off in B; B → A → B → A restored no chat or Send. Both documents refused Preview and Send; ${beforeOff[0]} connections/${beforeOff[1]} successful requests before off, 0 additional connections/requests while off.`);

      const name = 'ai-audit.jsonl', audit = fs.readFileSync(path.join(ud, name), 'utf8');
      const rows = audit.trimEnd().split('\n').map(JSON.parse);
      const requests = rows.filter(row => row.event === 'send');
      assert.deepEqual(requests.map(row => row.model), [...models, models[0], ...models]);
      assert.notEqual(requests[0].doc, requests[1].doc, 'first two sends must be attributed to different documents');
      assert.equal(new Set(requests.map(row => row.req)).size, fake.count);
      for (const { req, model } of requests) {
        assert.deepEqual(rows.filter(row => row.req === req).map(row => [row.event, row.provider, row.model]),
          [['send', 'local', model], ['answer', 'local', model]]);
      }
      for (const marker of [...projects, ...markers]) assert.ok(!audit.includes(marker), `whole audit must omit ${marker}`);

      // Prune revalidates every stored row. A fresh copy must survive byte for byte.
      const copyDir = tmp(), copy = path.join(copyDir, name);
      fs.writeFileSync(copy, audit, { mode: 0o600 });
      assert.deepEqual(createAudit({ userData: copyDir, salt: Buffer.alloc(32) }).prune(), { ok: true });
      assert.ok(fs.readFileSync(copy, 'utf8') === audit, 'every audit line must survive DR-27 validation');
      console.log(`T-27a/b L4: one fake provider; audit send/answer models ${requests.map(row => row.model).join(' → ')}; all ${rows.length} lines validated; zero project-name or question-marker matches.`);
    } finally {
      try { if (app) await app.close(); } finally { await fake.close(); }
    }
  });
};
