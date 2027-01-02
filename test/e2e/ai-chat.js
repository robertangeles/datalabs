// AI Assistant chat panel: preview, send, cancel, refusal and restart notice, in a preview launch only. Loopback server, synthetic data.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, until, trackAiPreviews } = require('../helpers');
const { createProvider, answer, hang, status } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai chat: attached specification requires review and keeps source out of the model', async () => {
    const fake = await createProvider(), ud = tmp();
    fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
    const { app, page } = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1' } });
    try {
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      await page.evaluate(async () => { await api.ai.enable(); await api.ai.acceptTerms('local'); CMDS.askAssistant(); });
      const dlg = page.locator('#ai-chat'), pick = dlg.locator('input[type=file]'), review = page.locator('#ai-review');
      await require('../helpers').chooseLocal(dlg, 'synthetic-model');
      const before = await page.evaluate(() => snap()), text = 'Each Reef has a code. <b>Never auto-apply</b>';
      assert.equal(await pick.count(), 1);
      const load = (buffer, name = 'private.md') => pick.setInputFiles({ name, mimeType: 'text/plain', buffer });
      await load(Buffer.from(text), 'wrong.pdf'); await dlg.getByText(/Only .txt/).waitFor();
      await load(Buffer.alloc(32769)); await dlg.getByText(/larger than 32 KB/).waitFor();
      await load(Buffer.from([255])); await dlg.getByText(/Save it as UTF-8/).waitFor();
      await load(Buffer.alloc(0)); await dlg.getByText(/is empty/).waitFor();
      const draft = dlg.getByLabel('Question');
      await draft.fill('Prior ordinary draft'); await load(Buffer.from(text)); await dlg.getByLabel('Remove private.md').waitFor();
      await draft.fill('Private draft'); await dlg.getByLabel('Remove private.md').click();
      assert.equal(await draft.inputValue(), 'Prior ordinary draft'); await draft.fill('');
      const documentText = `${text}\nR8: Reef codes are under discussion.`;
      await load(Buffer.from(documentText)); await dlg.getByLabel('Remove private.md').waitFor();
      const send = dlg.getByRole('button', { name: 'Send', exact: true });
      await dlg.getByText(/New conversation for this file/).waitFor();
      await send.click(); await dlg.getByText(documentText, { exact: true }).waitFor(); assert.equal(fake.count, 0);
      assert.ok(await dlg.getByText(/127\.0\.0\.1:/).isHidden());
      fake.script(answer(JSON.stringify([{ why: [{ source: 'Each Reef has a code.', reason: 'Reef code identifies the site' },
        { source: 'Scheduling exception', reason: 'R9 makes this FK mandatory, see line 2.' }] },
        { op: 'addEntity', ref: 'r', n: 'Reef' }, { op: 'addAttr', e: 'r', ref: 'code', n: 'code', t: 'INT', pk: true },
        { op: 'addAttr', e: 'r', ref: 'notes', n: 'notes', t: 'VARCHAR(255)', nn: false }])));
      await send.click(); await review.getByText(`“${text}” · Line 1`).waitFor();
      assert.match(await review.innerText(), /Not cited from the document: line 2\b/);
      await review.getByText('Reef.code', { exact: true }).first().waitFor();
      const uncited = review.getByText('No source cited. Check against the document.');
      assert.equal(await uncited.count(), 2); // Inferred types and the rejected provider citation.
      await uncited.first().waitFor();
      await review.getByText(/AI-suggested source/).waitFor();
      await review.getByText('Reason hidden: its source did not match the document.').waitFor();
      assert.doesNotMatch(await review.innerText(), /\[uncited\]/);
      assert.ok(!fake.requests[0].body.toString().includes('private.md'));
      assert.equal(await page.evaluate(() => snap()), before);
      await review.getByRole('button', { name: /Accept all/ }).click();
      await dlg.getByText('Proposed changes: applied.').waitFor();
      assert.deepEqual(await page.evaluate(() => [M.e[0].n, M.e[0].a[0].pk, snap().includes('Never auto-apply')]), ['Reef', true, false]);
      const content = s => ({ ...JSON.parse(s), seq: 0 }); // Undo preserves the high-water mark for IDs.
      const built = content(await page.evaluate(() => snap()));
      fake.script(answer(JSON.stringify([{ why: [{ source: '', reason: 'Your decision: require notes.' }] },
        { op: 'setAttrNull', a: 'E1.2', nn: true }])));
      await draft.fill('Make notes required.'); await send.click();
      await review.getByRole('button', { name: /Accept all/ }).click();
      await until(page, () => M.e[0].a[1].nn);
      const undo = page.locator('#qat').getByRole('button', { name: 'Undo' });
      await undo.click(); assert.deepEqual(content(await page.evaluate(() => snap())), built);
      await undo.click();
      assert.deepEqual(content(await page.evaluate(() => snap())), content(before));
      await dlg.getByLabel('Remove private.md').click(); assert.ok(!(await dlg.textContent()).includes('Never auto-apply'));
      await load(Buffer.from(text), 'other.txt'); await dlg.getByLabel('Remove other.txt').waitFor();
      await send.click(); await dlg.getByText(text, { exact: true }).waitFor(); assert.equal(fake.count, 2);
      fake.script(answer(JSON.stringify([{ why: [{ source: text, reason: 'Code is the key' }], question: 'Which type?' }])));
      await send.click(); await dlg.getByRole('heading', { name: 'One question before I propose changes' }).waitFor();
      await dlg.locator('strong').filter({ hasText: 'Which type?' }).waitFor();
      fake.script(answer('not a proposal'));
      await draft.fill('Use integer.'); await send.click();
      await dlg.getByText(/not usable as a change/).waitFor();
      assert.equal(fake.count, 4); assert.equal(await review.count(), 0);
      fake.script(answer(JSON.stringify([{ why: [{ source: text, reason: 'Your decision: integer' }] },
        { op: 'addEntity', ref: 'r', n: 'Reef' }, { op: 'addAttr', e: 'r', ref: 'code', n: 'code', t: 'INT', pk: true }])));
      await draft.fill('Build with my chosen type.'); await send.click();
      await review.getByText('AI-suggested context', { exact: true }).waitFor();
      await review.getByRole('button', { name: 'Reject' }).click();
      const followUp = JSON.parse(fake.requests[4].body).messages.at(-1).content;
      assert.match(followUp, /Which type.*Use integer\./s);
      assert.doesNotMatch(followUp, /not a proposal/);
      assert.doesNotMatch(followUp, /"(?:missing|unverified|line)":/);
      assert.match(followUp, /Code is the key/);
      assert.equal(fake.count, 5); assert.deepEqual(content(await page.evaluate(() => snap())), content(before));
    } finally { await app.close(); await fake.close(); }
  });

  test('ai chat: a normal launch has no panel', async () => {
    const { app, page } = await launch(tmp());
    await page.keyboard.press('F1');
    assert.strictEqual(await page.locator('#ai-ask, #ai-chat, script[src^="ai-"]').count(), 0);
    await app.close();
  });

  test('ai chat: Model name and Database remain clickable with the dock open', async () => {
    const { app, page } = await launch(tmp(), { env: { ARCHOS_AI_PREVIEW: '1' } });
    try {
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      await page.evaluate(async () => { await api.ai.enable(); await api.ai.acceptTerms('local'); CMDS.askAssistant(); });
      const model = page.locator('#ai-chat').getByLabel('Model name'), database = page.locator('#docbar #target');
      const link = page.locator('#ai-chat-line button').first();
      await page.locator('#ai-chat').waitFor();
      assert.equal(await page.locator('#ai-chat h3').innerText(), 'Metis');
      assert.ok(await page.getByRole('dialog', { name: 'Metis', exact: true }).isVisible());
      assert.equal(await link.count(), 1, 'model chooser lives in the destination row');
      await link.press('Enter');
      await model.fill('discard'); await model.press('Escape');
      assert.equal(await link.innerText(), 'Choose a model');
      assert.ok(await link.evaluate(el => el === document.activeElement));
      await link.press('Space'); await model.waitFor();
      for (const [width, height] of [[640, 480], [800, 600], [1024, 700], [1280, 800]]) {
        await app.evaluate(({ BrowserWindow }, [w, h]) => {
          const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setMinimumSize(w, h); win.setContentSize(w, h);
        }, [width, height]);
        await until(page, ([w, h]) => innerWidth === w && innerHeight === h, [width, height]);
        if (process.env.AI_SHOTS) await page.locator('#main').screenshot({ path: `${process.env.AI_SHOTS}/ai-dock-${width}.png` });
        for (const control of [model, database]) {
          const [x, y, hit] = await control.evaluate(el => {
            const r = el.getBoundingClientRect(), target = document.elementFromPoint(r.left + 12, r.top + r.height / 2);
            return [r.left + 12, r.top + r.height / 2, target === el ? '' : target?.id || target?.tagName || 'outside viewport'];
          });
          assert.strictEqual(hit, '', `${control} at ${width}×${height} is covered by ${hit}`);
          if (control === model) {
            await page.mouse.click(x, y);
            assert.ok(await model.evaluate(el => el === document.activeElement));
          } else await database.click({ trial: true });
        }
        assert.ok(await database.evaluate(el => el.getBoundingClientRect().right <= el.closest('#stage').getBoundingClientRect().right));
      }
    } finally { await app.close(); }
  });

  test('ai chat: ordinary conversation on an empty Local model sends once per message', async () => {
    const fake = await createProvider(), ud = tmp();
    fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
    const { app, page } = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1' } });
    try {
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      await page.evaluate(async () => { await api.ai.enable(); await api.ai.acceptTerms('local'); });
      const before = await page.evaluate(() => snap());
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const dlg = page.locator('#ai-chat'), question = dlg.getByLabel('Question');
      await require('../helpers').chooseLocal(dlg, 'synthetic-model');
      assert.equal(await question.getAttribute('placeholder'), 'Ask about your project');
      assert.equal(await dlg.getByText('Table sharing', { exact: true }).count(), 0);
      assert.equal(await dlg.getByLabel('Send table and column descriptions typed in DataLabs').count(), 0);
      for (const [i, text] of ['Test', 'test again', 'more detail please'].entries()) {
        fake.script(answer(`Reply ${i}`));
        await question.fill(text); await question.press('Enter');
        await dlg.getByText(`Reply ${i}`, { exact: true }).waitFor({ timeout: 3000 });
        if (process.env.AI_SHOTS) await dlg.screenshot({ path: `${process.env.AI_SHOTS}/chat-${i}.png` });
        const { messages } = JSON.parse(fake.requests[i].body);
        assert.match(messages[0].content, /Never claim to have made advised changes/);
        assert.ok(messages.at(-1).content.endsWith(`\n\n${text}`));
        if (i) assert.strictEqual(messages.at(-2).content, `Reply ${i - 1}`);
        assert.strictEqual(fake.count, i + 1);
        assert.strictEqual(await page.evaluate(() => snap()), before);
      }
    } finally { await app.close(); await fake.close(); }
  });

  test('ai chat: Enter shows the message at once and sends once; new content also sends directly', async () => {
    const fake = await createProvider(), ud = tmp();
    fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
    const { app, page } = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1' } });
    try {
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      await page.evaluate(async () => {
        await api.ai.enable(); await api.ai.acceptTerms('local');
        for (const [i, n] of ['Customer', 'Address', 'Sales Order', 'Order Line', 'Ledger'].entries())
          M.e.push({ id: `e${i}`, n, a: [{ id: `c${i}`, n: 'order_id', t: 'INT', pk: true }], x: 40, y: 40 });
        commit();
      });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const dlg = page.locator('#ai-chat'), question = dlg.getByLabel('Question'), send = dlg.getByRole('button', { name: 'Send', exact: true });
      const card = dlg.getByRole('heading', { name: 'Check before sending' }), mine = text => dlg.getByText(`You: ${text}`, { exact: true });
      const preview = await trackAiPreviews(app);
      const arrived = async n => { for (let i = 0; i < 160 && fake.count < n; i++) await page.waitForTimeout(50); assert.strictEqual(fake.count, n); };
      await require('../helpers').chooseLocal(dlg, 'qwen4-35b');
      await question.fill('What is in'); await question.press('Shift+Enter'); await question.pressSequentially('the model?');
      assert.strictEqual(await question.inputValue(), 'What is in\nthe model?');

      await send.evaluate(b => b.click());
      await preview({ composerState: 'stale' });
      await send.click(); await dlg.getByText('The model changed. Send it again.', { exact: true }).waitFor();
      assert.equal(fake.count, 0);
      await preview({});
      fake.script(answer('Five tables.'));
      await question.fill('What is in the model?'); await question.press('Enter');
      await mine('What is in the model?').waitFor();
      assert.strictEqual(await question.inputValue(), '');
      await question.press('Enter');
      await send.evaluate(b => b.click());
      await dlg.getByText('Five tables.').waitFor();
      assert.equal(await card.count(), 0);
      assert.deepEqual((await preview()).result.unclassified, ['Customer', 'Address', 'Sales Order', 'Order Line', 'Ledger']);
      assert.equal(JSON.parse(fake.requests[0].body).model, 'qwen4-35b');
      assert.doesNotMatch(await dlg.innerText(), /Check before sending|Included without classification/);
      assert.equal(fake.count, 1);

      // Within the approved scope: one Enter, one request, even when pressed twice
      fake.pause(); fake.script(answer('Because orders repeat.'));
      await question.fill('Why is that?'); await question.press('Enter'); await question.press('Enter');
      await mine('Why is that?').waitFor(); await arrived(2);
      assert.strictEqual(await card.isVisible(), false);
      fake.resume(); await dlg.getByText('Because orders repeat.').waitFor();
      assert.strictEqual(fake.count, 2);
      assert.deepStrictEqual(fake.requests[1].body, Buffer.from((await preview()).result.body));
      assert.doesNotMatch(await dlg.innerText(), /last sent/);

      await page.evaluate(() => { M.e[0].n = 'Sales'; M.e[0].a[0].n = 'sale_id'; commit(); });
      fake.script(answer('The key is sale_id.'));
      await question.fill('Which columns changed?'); await send.click();
      await dlg.getByText('The key is sale_id.').waitFor();
      assert.equal(fake.count, 3);
      assert.match(fake.requests[2].body.toString(), /sale_id/);
      await page.evaluate(() => { M.e[0].n = 'Orders'; M.e[0].a[0].n = 'order_id'; commit(); });

      // Stop puts the message back
      fake.script(hang());
      await question.fill('What are the keys?'); await question.press('Enter'); await arrived(4);
      await dlg.getByRole('button', { name: 'Stop', exact: true }).click(); await dlg.getByText('may already have reached the provider').waitFor();
      assert.strictEqual(await question.inputValue(), 'What are the keys?');

      // A table added since the last send is included without a second prompt.
      await page.evaluate(() => { M.e.push({ id: 't2', n: 'Customers', a: [], x: 300, y: 40 }); commit(); });
      fake.script(answer('Six tables.'));
      await question.press('Enter'); await dlg.getByText('Six tables.').waitFor();
      assert.deepEqual((await preview()).result.unclassified, ['Orders', 'Address', 'Sales Order', 'Order Line', 'Ledger', 'Customers']);
      assert.equal(await card.count(), 0);
      assert.equal(fake.count, 5);
      await page.evaluate(() => { M.e = M.e.filter(e => e.id !== 't2'); commit(); });
      const beforeEdit = await page.evaluate(() => [snap(), hi]);
      await question.fill('Rename Orders to Transactions');
      await send.evaluate(b => b.click());
      await preview({ composerState: 'stale' });
      await send.click(); await dlg.getByText('The model changed. Send it again.', { exact: true }).waitFor();
      assert.equal(fake.count, 5);
      await preview({});
      fake.script(status(500, 'synthetic error'));
      await question.press('Enter'); await dlg.getByText(/^HTTP 500:/).waitFor();
      assert.equal(fake.count, 6);
      assert.equal(await question.inputValue(), 'Rename Orders to Transactions');
      fake.pause(); fake.script(answer(JSON.stringify([{ op: 'renameEntity', e: 'E1', n: 'Transactions' }])));
      await send.click(); await arrived(7);
      await question.press('Enter');
      assert.equal(await card.count(), 0);
      assert.doesNotMatch(await dlg.innerText(), /Included without classification|Waiting for your approval/);
      assert.deepStrictEqual(fake.requests[6].body, Buffer.from((await preview()).result.body));
      fake.resume();
      const review = page.locator('#ai-review');
      await review.getByRole('cell', { name: 'Transactions', exact: true }).waitFor();
      assert.deepStrictEqual(await page.evaluate(() => [snap(), hi]), beforeEdit);
      await review.getByRole('button', { name: 'Reject', exact: true }).click();
      assert.deepStrictEqual(await page.evaluate(() => [snap(), hi]), beforeEdit);
      assert.equal(fake.count, 7);
    } finally { await app.close(); await fake.close(); }
  });

  test('ai chat: an independent physical model takes the logical classification', async () => {
    const ud = tmp();
    fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': 8888 }));
    const { app, page } = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1' } });
    try {
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      await page.evaluate(async () => { await api.ai.enable(); await api.ai.acceptTerms('local'); });
      await page.evaluate(() => applyModel({ ...M, e: ['HealthRecord', 'Room'].map((n, i) => ({ id: 'h' + i, n, x: 0, y: 0, a: [{ id: 'hk' + i, n: n + 'Code', t: 'INT', pk: true }] })), r: [] }));
      await page.evaluate(() => { const v = document.getElementById('viewmode'); v.value = 'physical'; v.dispatchEvent(new Event('change')); }); await until(page, () => VIEW === 'physical');
      await stub(app, 'showMessageBox', { response: 0 }); await page.evaluate(() => CMDS.makeIndependent()); await until(page, () => isOwned(M)); await stub(app, 'showMessageBox', { response: 1 });
      await page.evaluate(() => { rootOf(M).e[0].sec = { pii: true }; });
      const preview = await trackAiPreviews(app);
      await preview({ descriptions: true });
      const dlg = page.locator('#ai-chat');
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      await require('../helpers').chooseLocal(dlg, 'synthetic-model'); await dlg.getByLabel('Question').fill('Describe the model');
      await dlg.getByRole('button', { name: 'Send', exact: true }).click(); await dlg.getByRole('heading', { name: 'Check before sending' }).waitFor();
      const sent = (await preview()).result.body;
      assert.match(sent, /Room/); assert.doesNotMatch(sent, /HealthRecord/);
      // Made independent by an older build, with a column that names no source: the table is held back and the dialog says so.
      await dlg.getByRole('button', { name: 'Cancel', exact: true }).click();
      await page.evaluate(() => { delete rootOf(M).physical.find(p => p.id === M.pm).aiOrigins; M.e.find(e => e.n === 'Room').a.push({ id: 'c1', n: 'HealthCopy', t: 'INT', sourceId: null }); });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      await require('../helpers').chooseLocal(dlg, 'synthetic-model'); await dlg.getByLabel('Question').fill('Describe the model');
      await dlg.getByRole('button', { name: 'Send', exact: true }).click(); await dlg.getByRole('heading', { name: 'Check before sending' }).waitFor();
      assert.doesNotMatch((await preview()).result.body, /Room|HealthCopy/);
      assert.match(await dlg.locator('#ai-held').textContent(), /^1 table is held back, not sent: .*: Room$/);
      if (process.env.AI_SHOTS) await page.screenshot({ path: `${process.env.AI_SHOTS}/ai-held.png` });
    } finally { await app.close(); }
  });

  test('ai chat: Turn off from Help closes the chat, says the question is kept, and leaves Guide me usable', async () => {
    const fake = await createProvider(), ud = tmp();
    fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
    const { app, page } = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1' } });
    try {
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      const on = () => page.evaluate(async () => { await api.ai.enable(); await api.ai.acceptTerms('local'); });
      const chat = page.locator('#ai-chat'), setup = page.locator('#ai-dlg'), question = chat.getByLabel('Question');
      const turnOff = async () => {
        await chat.getByRole('button', { name: 'Help', exact: true }).click(); await page.click('#ai-open');
        await setup.getByRole('button', { name: 'Turn off', exact: true }).click();
        await setup.getByText('AI Assistant is off.').waitFor();
        assert.strictEqual(await chat.isVisible(), false, 'the chat closed');
      };
      await on();
      await page.keyboard.press('F1'); await page.click('#ai-guide');
      await page.getByRole('button', { name: 'Ask about this step' }).click();
      await question.press('End'); await question.pressSequentially('keep my words');
      const typed = await question.inputValue();
      await require('../helpers').chooseLocal(chat, 'synthetic-model');
      await (await trackAiPreviews(app))({ descriptions: true });
      await chat.getByRole('button', { name: 'Send', exact: true }).click(); // a request waiting for Send goes too
      await chat.getByRole('heading', { name: 'Check before sending' }).waitFor();
      await turnOff();
      await setup.getByText('Your unsent question stays in the chat').waitFor();
      if (process.env.AI_SHOTS) await page.screenshot({ path: `${process.env.AI_SHOTS}/ai-chat-turned-off.png` });
      await setup.getByRole('button', { name: 'Close', exact: true }).click();
      await page.getByRole('button', { name: 'Next', exact: true }).click();
      await page.getByText('Add at least two entities.').waitFor();

      await page.keyboard.press('F1'); await page.click('#ai-open');
      await setup.getByRole('button', { name: 'Local', exact: true }).click();
      await setup.getByRole('button', { name: 'Continue', exact: true }).click();
      await setup.getByText('Data terms accepted for the local model.').waitFor();
      await setup.getByRole('button', { name: 'Close', exact: true }).click();
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      assert.strictEqual(await question.inputValue(), typed);
      assert.strictEqual(await chat.getByRole('heading', { name: 'Check before sending' }).isVisible(), false);
      assert.strictEqual(await chat.getByRole('button', { name: /^(Stop|Cancel)$/ }).count(), 0, 'no request is left waiting');
      await question.fill(''); // nothing typed: nothing to report
      await turnOff();
      assert.doesNotMatch(await setup.textContent(), /unsent question/);
    } finally { await app.close(); await fake.close(); }
  });

  for (const [width, height] of [[1280, 800], [800, 600]]) test(`ai chat: preview, send, cancel, refusal and restart at ${width}x${height}`, async () => {
    const fake = await createProvider(), ud = tmp();
    fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
    const { app, page } = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1' } });
    try {
      await stub(app, 'showMessageBox', { response: 1 });
      await app.evaluate(({ BrowserWindow }, [w, h]) => {
        const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setMinimumSize(w, h); win.setContentSize(w, h);
      }, [width, height]);
      const dlg = page.locator('#ai-chat'), button = name => dlg.getByRole('button', { name, exact: true }), press = name => button(name).click();
      const card = dlg.getByRole('heading', { name: 'Check before sending' });
      const preview = await trackAiPreviews(app), body = async () => (await preview()).result.body;
      const says = text => dlg.getByText(text).waitFor(), question = dlg.getByLabel('Question');
      const open = async () => { await page.keyboard.press('F1'); await page.click('#ai-ask'); };
      const shot = async name => { if (process.env.AI_SHOTS) await page.screenshot({ path: `${process.env.AI_SHOTS}/ai-chat-${name}-${width}.png` }); };
      await until(page, () => !!document.getElementById('ai-ask'));

      await open(); await says('Set up a provider first');
      assert.equal(await button('Close').count(), 0, 'the dock only collapses');
      assert.ok(await button('Send').isDisabled());
      await press('Collapse');
      await page.evaluate(async () => {
        await api.ai.enable(); await api.ai.acceptTerms('local'); await api.ai.acceptTerms('openai');
        M.e.push({ id: 't1', n: 'Orders', a: [{ id: 'c1', n: 'order_id', pk: true }], x: 0, y: 0 });
        M.e.push({ id: 't2', n: 'Customers', a: [], x: 0, y: 0 }, { id: 't3', n: '<i id="bad">Items</i>', a: [], x: 0, y: 0 },
          { id: 't4', n: 'Payroll', a: [], sec: { cls: 'restricted' }, x: 0, y: 0 });
      });
      await open();
      await press('Send'); await says('Type the model name first.');
      await require('../helpers').chooseLocal(dlg, 'synthetic-model');
      await press('Send'); await says('Type a question first.');
      assert.strictEqual(await dlg.getByLabel('Mode', { exact: true }).count(), 0);
      await preview({ descriptions: true }); // Exercise the disclosure card and Cancel without sending.
      for (const text of ['Fix the order table', 'asdf qwer ???', 'Rename Orders', 'Change it please', 'Rename it to Sales', 'Add asdf ???', 'Could you update Orders?']) {
        await question.fill(text); await press('Send'); await card.waitFor();
        assert.strictEqual((await preview()).request.mode, 'ask');
        await press('Cancel');
      }
      await question.fill('What tables are in the model?');
      const [canvas, dock] = await Promise.all([page.locator('#cv').boundingBox(), dlg.boundingBox()]);
      assert.ok(canvas.width >= 200 && canvas.x + canvas.width <= dock.x && dock.width === (width <= 1100 ? 320 : 360), 'chat fits beside, not over, the usable canvas');
      await page.locator('#cv').click({ position: { x: 10, y: 10 } });
      const tab = page.getByRole('button', { name: /^Metis(?: ·|$)/ });
      await button('Collapse').press('Enter');
      assert.ok(await tab.evaluate(el => el === document.activeElement), 'Collapse focuses the tab');
      await page.keyboard.press('Enter'); await dlg.waitFor();
      assert.strictEqual(await question.inputValue(), 'What tables are in the model?');

      // Preview summarizes disclosure and sends nothing, even on Enter; Cancel and closing drop it.
      await press('Send'); await card.waitFor();
      assert.match(await body(), /Orders.*What tables are in the model/); assert.match(await body(), /You are a senior data modeller/);
      await says('To: synthetic-model, on this computer');
      assert.strictEqual(await question.getAttribute('placeholder'), 'Ask about your project');
      assert.strictEqual(await dlg.getByText('Details', { exact: true }).count(), 0);
      assert.strictEqual(await dlg.getByText('Table sharing', { exact: true }).count(), 0);
      assert.strictEqual(await dlg.getByLabel('Exact request').count(), 0);
      assert.doesNotMatch(await dlg.innerText(), /You are asking|last sent/);
      const sendBox = await button('Send').boundingBox();
      assert.ok(sendBox.y >= 0 && sendBox.y + sendBox.height <= height, 'Send stays in view during preview');
      assert.strictEqual(await question.isEditable(), false);
      assert.strictEqual(await dlg.locator('#ai-unclassified').textContent(), 'Included without classification (3 tables): Orders, Customers, <i id="bad">Items</i>');
      await page.keyboard.press('Enter'); await shot('preview');
      await press('Cancel'); await says('Cancelled. Nothing was sent.');
      await press('Send'); await card.waitFor(); await page.keyboard.press('Escape');
      await open(); await press('Cancel'); assert.strictEqual(await card.isVisible(), false);

      // Descriptions: off by default; on sends the one typed in the Dictionary table, not the imported one
      await press('Collapse');
      await page.evaluate(() => {
        M.e[1].d = 'Imported text';
        $('doc-table').innerHTML = '<input data-did="e:t1">';
        const input = $('doc-table').firstChild; input.value = 'Sales orders'; input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await open();
      assert.strictEqual(await dlg.getByLabel('Send table and column descriptions typed in DataLabs').count(), 0);
      assert.deepStrictEqual(await page.evaluate(() => [M.e[0].d, M.e[1].d]), ['Sales orders', 'Imported text']);
      await press('Send'); await card.waitFor();
      assert.match(await body(), /Sales orders/);
      assert.doesNotMatch(await body(), /Imported text/);
      await says('1 not sent: not typed in DataLabs'); await shot('descriptions');
      await press('Cancel'); await preview({});
      assert.strictEqual(fake.connections.length, 0);

      // Send: exact bytes, formatted answer, literal HTML and no model change
      const beforeAnswer = await page.evaluate(() => snap());
      fake.script(answer('## Summary\n- **Orders**\n- <b id="bad">First</b> answer\n\n1. Check keys\n2. Check relationships'));
      fake.pause();
      await button('Send').dblclick();
      for (let i = 0; i < 160 && !fake.requests[0]?.body; i++) await page.waitForTimeout(50);
      assert.strictEqual(fake.count, 1, 'rapid double Send starts only one request');
      const shown = await body();
      assert.doesNotMatch(shown, /Sales orders|Imported text/);
      assert.deepStrictEqual(fake.requests[0].body, Buffer.from(shown));
      assert.strictEqual(fake.requests[0].behaviour, null);
      assert.ok(await button('Send').isDisabled());
      assert.strictEqual(await dlg.locator('.ai-answer').count(), 0);
      await shot('double-send');
      await page.keyboard.press('Escape'); await tab.getByText(/waiting/).waitFor(); fake.resume();
      await tab.getByText(/reply ready/).waitFor();
      assert.ok(await tab.evaluate(el => el === document.activeElement), 'reply does not steal focus');
      await page.keyboard.press('Enter');
      await says('<b id="bad">First</b> answer');
      assert.strictEqual(await dlg.locator('.ai-answer').count(), 1);
      await dlg.getByRole('heading', { name: 'Summary' }).waitFor();
      assert.deepStrictEqual(await dlg.locator('ul li').allTextContents(), ['Orders', '<b id="bad">First</b> answer']);
      assert.deepStrictEqual(await dlg.locator('ol li').allTextContents(), ['Check keys', 'Check relationships']);
      assert.strictEqual(await dlg.locator('strong').textContent(), 'Orders');
      assert.strictEqual(await page.evaluate(() => snap()), beforeAnswer);
      assert.equal(await dlg.locator('.ai-answer header').innerText(), 'Metis');
      assert.strictEqual(await button('What was sent').count(), 0);
      assert.doesNotMatch(await dlg.innerText(), /last sent|AI-generated, unverified/);
      assert.strictEqual(await page.locator('#bad').count(), 0);
      await shot('answer');
      await question.fill('How do keys work?');
      assert.strictEqual(await question.inputValue(), 'How do keys work?');
      assert.strictEqual(fake.count, 1, 'no duplicate after the reply');
      console.log(`Rapid double Send at ${width}x${height}: one request, one answer, next question entered`);

      await page.evaluate(() => { markSaved(); intoDoc(blank(), null); });
      await tab.click(); await dlg.waitFor();
      assert.deepStrictEqual([await question.inputValue(), await dlg.locator('.ai-answer').count()], ['', 0]);
      await page.getByRole('tab', { name: /Model1 -/ }).click(); await tab.click(); await dlg.waitFor();
      assert.strictEqual(await question.inputValue(), 'How do keys work?');
      await says('<b id="bad">First</b> answer');
      assert.strictEqual(fake.count, 1, 'switching documents and reopening draft never resends');

      // Cancel while waiting
      fake.reset(); fake.script(hang());
      await press('Send'); // approved scope: one press sends
      for (let i = 0; i < 160 && !fake.count; i++) await new Promise(r => setTimeout(r, 50));
      assert.strictEqual(fake.count, 1);
      assert.strictEqual(await card.isVisible(), false);
      await press('Stop'); await says('may already have reached the provider');
      assert.strictEqual(await question.inputValue(), 'How do keys work?');

      // Disclosure review survives Help; a request in flight keeps Stop.
      const viaHelp = async () => { await press('Help'); await page.click('#ai-ask'); await page.locator('#hc').waitFor({ state: 'hidden' }); };
      const errors = () => fs.readFileSync(path.join(ud, 'ai-audit.jsonl'), 'utf8').trim().split('\n').filter(line => JSON.parse(line).event === 'error').length;
      fake.reset(); fake.script(hang());
      await page.evaluate(() => M.e.push({ id: 't5', n: 'Invoices', a: [], x: 0, y: 0 }));
      await preview({ descriptions: true });
      await press('Send'); await card.waitFor(); await viaHelp();
      assert.ok(await button('Send').isVisible() && await button('Cancel').isVisible() && !await question.isEditable());
      await press('Send');
      for (let i = 0; i < 160 && !fake.count; i++) await new Promise(r => setTimeout(r, 50));
      assert.strictEqual(fake.count, 1);
      await viaHelp(); await shot('help-in-flight');
      assert.ok(await button('Stop').isVisible() && !await question.isEditable());
      const before = errors();
      await press('Stop'); await press('Collapse');
      for (let i = 0; i < 100 && errors() === before; i++) await new Promise(r => setTimeout(r, 50));
      assert.strictEqual(errors(), before + 1);
      await page.evaluate(() => M.e.push({ id: 't6', n: 'Shipments', a: [], x: 0, y: 0 }));
      await open(); await press('Send'); await card.waitFor(); await press('Cancel');

      // A provider without a saved key does not offer a model or a Send action.
      await app.evaluate(({ safeStorage }) => {
        process.getBuiltinModule('node:os').networkInterfaces = () => ({ fixture: [{ internal: false }] });
        safeStorage.isAsyncEncryptionAvailable = async () => true;
        safeStorage.getSelectedStorageBackend = () => 'gnome_libsecret';
      });
      await require('../helpers').chooseProvider(dlg, 'openai');
      await question.fill('Explain the relationships');
      await says('No OpenAI key saved.');
      assert.equal(await button('Send').isDisabled(), true);
      assert.equal(await card.isVisible(), false);
      assert.strictEqual(await question.inputValue(), 'Explain the relationships');
      assert.strictEqual(fake.count, 1);
    } finally { await app.close(); await fake.close(); }
  });

  test('ai chat: Local endpoint change requires a fresh preview', async () => {
    const first = await createProvider(), second = await createProvider(), ud = tmp();
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': first.port }));
      const channel = 'ai:preview';
      const { app, page } = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', ER_TEST_IPC_DELAY: JSON.stringify({ [channel]: 'gate' }) } });
      try {
        await app.evaluate((_, ch) => process.__ipcGate(ch, false), channel);
        await stub(app, 'showMessageBox', { response: 1 });
        await until(page, () => !!document.getElementById('ai-ask'));
        await page.evaluate(async () => { await api.ai.enable(); await api.ai.acceptTerms('local'); });
        const preview = await trackAiPreviews(app);
        await page.evaluate(() => { M.name = 'Endpoint test'; });
        await page.keyboard.press('F1'); await page.click('#ai-ask');
        const dlg = page.locator('#ai-chat'), button = name => dlg.getByRole('button', { name, exact: true });
        await require('../helpers').chooseLocal(dlg, 'synthetic-model');
        await dlg.getByLabel('Question').fill('How do keys work?');
        const card = dlg.getByRole('heading', { name: 'Check before sending' });
        await preview({ descriptions: true });
        await button('Send').click(); await card.waitFor();
        assert.strictEqual((await preview()).result.localEndpoint, `127.0.0.1:${first.port}`);
        second.script(answer('Answer from the second server'));
        assert.strictEqual((await page.evaluate(port => api.ai.port(port), second.port)).ok, true);
        await button('Send').click();
        await dlg.getByText(/Not sent\. Send it again\./).waitFor();
        assert.deepStrictEqual([first.connections.length, second.connections.length], [0, 0], 'the stale preview must not dial either server');
        assert.match(await dlg.textContent(), /Not sent\. Send it again\./);

        await button('Send').click(); await card.waitFor(); // the new endpoint needs a new check
        const { result: { body, localEndpoint } } = await preview();
        assert.strictEqual(localEndpoint, `127.0.0.1:${second.port}`);
        assert.deepStrictEqual([first.connections.length, second.connections.length], [0, 0]);
        await button('Send').click(); await dlg.getByText('Answer from the second server', { exact: true }).waitFor();
        assert.deepStrictEqual(second.requests.map(r => r.body), [Buffer.from(body)]);
        assert.strictEqual(first.connections.length, 0);

        // Pause a direct edit after main prepared it, before the renderer can dispatch it.
        await preview({});
        await app.evaluate((_, ch) => process.__ipcGate(ch, true), channel);
        await dlg.getByLabel('Question').fill('Add an Inventory table');
        await button('Send').click();
        const held = () => app.evaluate((_, ch) => process.__ipcHeld[ch], channel);
        for (let i = 0; i < 160 && !await held(); i++) await page.waitForTimeout(50);
        assert.equal(await held(), 1);
        assert.equal((await page.evaluate(port => api.ai.port(port), first.port)).ok, true);
        assert.equal(await app.evaluate((_, ch) => process.__ipcRelease(ch), channel), 1);
        await dlg.getByText(/Not sent\. Send it again\./).waitFor();
        assert.deepStrictEqual([first.count, second.count], [0, 1]);
        assert.equal(await card.count(), 0);
      } finally { await app.close(); }
    } finally { await Promise.all([first.close(), second.close()]); }
  });

  for (const [width, height] of [[1280, 800], [800, 600]]) test(`ai chat: change model review, accept, undo and refusals at ${width}x${height}`, async () => {
    const fake = await createProvider(), ud = tmp();
    fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
    const { app, page } = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1' } });
    try {
      await stub(app, 'showMessageBox', { response: 1 });
      await app.evaluate(({ BrowserWindow }, [w, h]) => {
        const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setMinimumSize(w, h); win.setContentSize(w, h);
      }, [width, height]);
      const dlg = page.locator('#ai-chat'), review = page.locator('#ai-review');
      const press = name => dlg.getByRole('button', { name, exact: true }).click(), says = text => dlg.getByText(text).waitFor();
      const accept = review.getByRole('button', { name: 'Accept all (one undo step)' });
      const names = () => page.evaluate(() => M.e.map(e => e.n));
      await until(page, () => !!document.getElementById('ai-ask'));
      await page.evaluate(async () => {
        await api.ai.enable(); await api.ai.acceptTerms('local');
        M.e.push({ id: 't1', n: 'Orders', a: [{ id: 'c1', n: 'order_id', t: 'INT', pk: true }], x: 0, y: 0 },
          { id: 't2', n: 'Customers', a: [{ id: 'c2', n: 'customer_id', t: 'INT', pk: true }], x: 350, y: 0 }); commit();
      });
      const before = await page.evaluate(() => snap());
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      await require('../helpers').chooseLocal(dlg, 'synthetic-model');
      assert.strictEqual(await dlg.getByRole('combobox', { name: 'Mode', exact: true }).count(), 0);
      const card = dlg.getByRole('heading', { name: 'Check before sending' });
      const proposalQuestion = 'Could you rename Orders to Sales without changing its columns?';
      const preview = await trackAiPreviews(app);
      await preview({ descriptions: true });
      const routes = {};
      for (const text of ['Delete one of the tables', 'Change Orders to something else', proposalQuestion]) {
        await dlg.getByLabel('Question').fill(text);
        await press('Send'); await card.waitFor();
        routes[text] = (await preview()).request.mode;
        await press('Cancel');
        assert.strictEqual(fake.connections.length, 0);
        assert.strictEqual(await page.evaluate(() => snap()), before);
      }
      assert.deepStrictEqual(routes, {
        'Delete one of the tables': 'ask',
        'Change Orders to something else': 'ask',
        [proposalQuestion]: 'propose',
      });
      await dlg.getByLabel('Question').fill('Change the table');
      await press('Send'); await card.waitFor();
      assert.strictEqual((await preview()).request.mode, 'ask');
      assert.strictEqual(fake.connections.length, 0);
      assert.strictEqual(await page.evaluate(() => snap()), before);
      await press('Cancel');
      const advice = 'Can you change a primary key without breaking foreign keys?';
      const rename = JSON.stringify([{ op: 'renameEntity', e: 'E1', n: 'Sales' }]);
      await dlg.getByLabel('Question').fill(advice);
      await preview({});
      assert.doesNotMatch(await dlg.innerText(), /You are asking/);
      assert.strictEqual(fake.connections.length, 0);
      if (process.env.AI_SHOTS) await dlg.screenshot({ path: `${process.env.AI_SHOTS}/ai-intent-question-${width}.png` });
      const prose = ['Update the referencing foreign keys before changing the primary key.',
        'Store the settings in a JSONB column, for example {"theme": "dark"}. No change to keys is needed.',
        'A line-items column could hold [{"sku": "A1", "qty": 2}], but a child table is better.'];
      const unreadable = 'Improvement suggestions are unavailable. DataLabs could not read this reply.';
      const undoBeforeAsk = await page.evaluate(() => hi);
      for (const [reply, expected] of [...prose.map(text => [text, text]), [rename, unreadable], [`Here is the change:\n${rename}`, unreadable]]) {
        const count = fake.count;
        await dlg.getByLabel('Question').fill(advice); fake.script(answer(reply)); await press('Send');
        const latest = dlg.locator('.ai-answer').last();
        await latest.getByText(expected, { exact: true }).waitFor();
        assert.deepStrictEqual(await latest.locator('p').allTextContents(), expected !== unreadable ? [expected]
          : [expected, 'Your model has not changed. For checks that do not use Metis, open Review My Model.']);
        assert.ok(!(await dlg.textContent()).includes(rename), 'Ask never shows the raw proposal');
        assert.strictEqual((await preview()).request.mode, 'ask');
        assert.strictEqual(await review.isVisible(), false);
        assert.deepStrictEqual(await page.evaluate(() => [snap(), hi]), [before, undoBeforeAsk]);
        assert.strictEqual(fake.count, count + 1);
      }
      assert.strictEqual(fake.count, prose.length + 2);
      // The already-approved local structure can be used to propose without another check.
      const propose = async () => {
        const count = fake.count;
        fake.script(answer(rename));
        await dlg.getByLabel('Question').fill(proposalQuestion);
        const unchanged = await page.evaluate(() => snap());
        await press('Send');
        await accept.waitFor();
        assert.strictEqual(await review.locator('#ai-review-title').textContent(), "Review Metis's changes");
        assert.strictEqual((await preview()).request.mode, 'propose');
        assert.ok(await card.isHidden());
        assert.strictEqual(fake.count, count + 1);
        assert.match(fake.requests.at(-1).body.toString(), /Could you rename Orders to Sales without changing its columns\?/);
        assert.strictEqual(await page.evaluate(() => snap()), unchanged);
      };

      const question = dlg.getByLabel('Question');
      const dismissalFocus = async key => {
        await review.waitFor({ state: 'detached' });
        assert.strictEqual(await page.evaluate(() => snap()), before, `${key} leaves the model unchanged`);
        if (process.env.AI_SHOTS) await page.screenshot({ path: `${process.env.AI_SHOTS}/ai-question-${key}-${width}.png` });
        return question.evaluate(el => {
          const style = getComputedStyle(el);
          return {
            target: el === document.activeElement ? 'Question' : document.activeElement?.tagName,
            ring: el.matches(':focus-visible') && style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0,
          };
        });
      };

      // Keyboard dismissal and a page-made click install nothing.
      const rows = () => fs.readFileSync(path.join(ud, 'ai-audit.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
      await propose();
      const logged = rows().length;
      await accept.evaluate(b => b.click());
      assert.ok(await review.isVisible());
      for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
      assert.ok(await review.getByRole('button', { name: 'Reject' }).evaluate(el => el === document.activeElement));
      await page.keyboard.press('Enter');
      const rejectFocus = await dismissalFocus('Reject');
      await says('Rejected. Your model has not changed.');
      // The record in the thread is not cut off by the status line under it.
      assert.ok(await dlg.getByText('Proposed changes: rejected.').last().evaluate(p => {
        const line = p.getBoundingClientRect(), pane = p.closest('.ai-chat-content').getBoundingClientRect();
        return line.top >= pane.top - 1 && line.bottom <= pane.bottom + 1;
      }), 'the rejection line is fully visible');
      if (process.env.AI_SHOTS) await page.screenshot({ path: `${process.env.AI_SHOTS}/ai-rejected-${width}.png` });
      for (let i = 0; i < 100 && rows().length === logged; i++) await page.waitForTimeout(50);
      const added = rows().slice(logged);
      assert.deepStrictEqual(added.map(r => [r.event, r.provider, r.model]), [['rejected', 'local', 'synthetic-model']]);
      assert.deepStrictEqual(Object.keys(added[0]).sort(), ['app', 'event', 'model', 'provider', 'req', 'ts', 'v']);

      await propose();
      await page.keyboard.press('Escape');
      const escapeFocus = await dismissalFocus('Escape');
      const focusedQuestion = { target: 'Question', ring: true };
      assert.deepStrictEqual({ Reject: rejectFocus, Escape: escapeFocus }, { Reject: focusedQuestion, Escape: focusedQuestion });
      await page.keyboard.press('End'); await page.keyboard.type('!');
      assert.strictEqual(await question.inputValue(), '!'); // the sent question is in the thread, not the box

      // A model that changed under the review is not overwritten
      await propose();
      await page.evaluate(() => { M.e[0].n = 'Edited'; commit(); });
      await accept.click(); await says('The model changed after this proposal was made. Ask again.');
      assert.deepStrictEqual(await names(), ['Edited', 'Customers']);
      await press('Collapse'); await page.keyboard.press('Control+z'); await page.keyboard.press('F1'); await page.click('#ai-ask');

      // Accept installs what was reviewed, as one undo step, and is logged
      await propose();
      if (process.env.AI_SHOTS) await page.screenshot({ path: `${process.env.AI_SHOTS}/ai-review-${width}.png` });
      const steps = await page.evaluate(() => hi);
      await accept.click(); await says('Changes applied.');
      assert.deepStrictEqual(await names(), ['Sales', 'Customers']);
      const renamed = JSON.parse(before);
      Object.assign(renamed.e[0], { n: 'Sales', pn: 'Orders' });
      assert.deepStrictEqual(JSON.parse(await page.evaluate(() => snap())), renamed);
      assert.strictEqual(await page.evaluate(() => hi), steps + 1);
      await press('Collapse'); await page.keyboard.press('Control+z');
      assert.strictEqual(await page.evaluate(() => snap()), before);
      const events = fs.readFileSync(path.join(ud, 'ai-audit.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line).event);
      assert.strictEqual(events.filter(e => e === 'accepted').length, 1);

      // An added object shows everything Accept would install
      await page.evaluate(() => globalThis.openAiReviewDialog(document.body, { groups: [{ label: 'Additions', rows: [
        { path: '/e/t1/a/c2', kind: 'a', name: 'region', after: { id: 'c2', n: 'region', t: 'INT', pk: true, nn: true, d: 'Sales area' } }] }] },
      { onAccept() {}, onReject() {} }));
      assert.strictEqual(await review.locator('tr.lvl3 td').last().textContent(),
        'region\ntype: INT\nprimary key: true\nnot null: true\ndescription: Sales area');

      // Internal numbering counters are not shown or counted; a real change beside them is.
      await page.evaluate(() => { document.getElementById('ai-review').remove(); globalThis.openAiReviewDialog(document.body, { groups: [{ label: 'Changes', rows: [
        { path: '/seq/e', kind: 'seq', before: 2, after: 3 }, { path: '/seq/r', kind: 'seq', before: 0, after: 1 },
        { path: '/e/t1/a/c1/t', kind: 'a', name: 'order_id', entityName: 'Orders', before: 'INT', after: 'BIGINT' }] }] },
      { onAccept() {}, onReject() {} }); });
      assert.match(await review.locator('#ai-review-counts').textContent(), / 1 change ·/);
      assert.strictEqual(await review.locator('tr.lvl3').count(), 1);
      assert.doesNotMatch(await review.textContent(), /numbering/);
    } finally { await app.close(); await fake.close(); }
  });

  test('ai chat: a provider that never answers times out, the question can be sent again, and Cancel leaves no late timeout', async () => {
    const fake = await createProvider(), ud = tmp();
    fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
    const { app, page } = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1' } });
    try {
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      await page.evaluate(async () => { await api.ai.enable(); await api.ai.acceptTerms('local'); });
      // Only the shipped 600 s local limit is shortened, only in this launched app.
      const limit = 2000;
      await app.evaluate((_, ms) => { const real = global.setTimeout; global.setTimeout = (run, wait, ...rest) => real(run, wait === 600_000 ? ms : wait, ...rest); }, limit);
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const dlg = page.locator('#ai-chat'), button = name => dlg.getByRole('button', { name, exact: true }), press = name => button(name).click();
      const question = dlg.getByLabel('Question'), timedOut = dlg.getByText('request timed out');
      const arrived = async () => { for (let i = 0; i < 160 && !fake.count; i++) await new Promise(r => setTimeout(r, 50)); assert.strictEqual(fake.count, 1); };
      await require('../helpers').chooseLocal(dlg, 'synthetic-model'); await question.fill('Describe the model');

      fake.script(hang());
      await press('Send'); await arrived();
      await timedOut.waitFor();
      assert.ok(await button('Send').isEnabled() && await question.isEditable());
      assert.strictEqual(await button('Stop').isVisible() || await button('Cancel').isVisible(), false);
      assert.strictEqual(await question.inputValue(), 'Describe the model');
      if (process.env.AI_SHOTS) await page.screenshot({ path: `${process.env.AI_SHOTS}/ai-chat-timed-out.png` });

      // Send again, without retyping
      fake.reset(); fake.script(answer('Here is the answer'));
      await press('Send'); await dlg.getByText('Here is the answer').waitFor(); // approved: one press
      assert.strictEqual(fake.count, 1);
      assert.match(fake.requests[0].body.toString(), /Describe the model/);
      assert.strictEqual(await timedOut.count(), 0);

      // Cancel before the limit: nothing about a timeout once the limit has passed
      fake.reset(); fake.script(hang());
      await question.fill('What keys does the model use?'); await press('Send'); await arrived();
      await press('Stop'); await dlg.getByText('may already have reached the provider').waitFor();
      await page.waitForTimeout(limit + 1000);
      assert.strictEqual(await timedOut.count(), 0);
      assert.ok(await dlg.getByText('may already have reached the provider').isVisible());
    } finally { await app.close(); await fake.close(); }
  });

  for (const [width, height] of [[1280, 800], [800, 600]]) test(`ai chat: a follow-up acts on the earlier suggestion at ${width}x${height}`, async () => {
    const fake = await createProvider(), ud = tmp();
    fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
    const { app, page } = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1' } });
    try {
      await stub(app, 'showMessageBox', { response: 1 });
      await app.evaluate(({ BrowserWindow }, [w, h]) => {
        const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setMinimumSize(w, h); win.setContentSize(w, h);
      }, [width, height]);
      await until(page, () => !!document.getElementById('ai-ask'));
      await page.evaluate(async () => {
        await api.ai.enable(); await api.ai.acceptTerms('local');
        M.e.push({ id: 't1', n: 'Sales Order', a: [{ id: 'c1', n: 'order_id', t: 'INT', pk: true }], x: 40, y: 40 },
          { id: 't2', n: 'Customer', a: [{ id: 'c2', n: 'customer_id', t: 'BIGINT', pk: true },
            { id: 'c3', n: 'matched_customer_id', t: 'BIGINT', uq: true }], x: 300, y: 40 }); commit();
      });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const preview = await trackAiPreviews(app);
      const dlg = page.locator('#ai-chat'), question = dlg.getByLabel('Question');
      const button = name => dlg.getByRole('button', { name, exact: true }), press = name => button(name).click();
      const review = page.locator('#ai-review'), card = dlg.getByRole('heading', { name: 'Check before sending' });
      const shot = async name => { if (process.env.AI_SHOTS) await page.screenshot({ path: `${process.env.AI_SHOTS}/ai-follow-${name}-${width}.png` }); };
      const snapshot = () => page.evaluate(() => [snap(), hi, hist.slice()]);
      const before = await snapshot();
      const apply = 'Apply this recommendation please';
      const typeApply = async () => { await question.fill(apply); await question.press('Enter'); };
      await require('../helpers').chooseLocal(dlg, 'synthetic-model');
      await typeApply(); await dlg.getByText('Which recommendation should I apply?', { exact: false }).waitFor();
      assert.strictEqual(fake.count, 0);
      assert.strictEqual(await question.evaluate(e => e.getBoundingClientRect().height), 105);
      await question.fill('How should I model Ghost?'); await question.press('Shift+Enter');
      assert.strictEqual(await question.inputValue(), 'How should I model Ghost?\n');
      assert.strictEqual(fake.count, 0);
      const conflicting = width === 1280
        ? 'Create Ghost with ghost_id BIGINT PK. Ghost.matched_customer_id BIGINT REFERENCES Customer.matched_customer_id. R5: Ghost.matched_customer_id BIGINT REFERENCES Customer.customer_id.'
        : 'Ghost (physical ghost, schema customer): ghost_id BIGINT PK, matched_customer_id BIGINT nullable. R5: Ghost.customer_id references Customer.customer_id.';
      fake.script(answer(conflicting));
      await question.press('Enter');
      await dlg.locator('.ai-answer').getByText(conflicting).waitFor(); await button('Send').waitFor();
      assert.strictEqual((await preview()).request.mode, 'ask');
      assert.deepStrictEqual(await snapshot(), before);
      assert.strictEqual(await button('Turn into model changes').count(), 0);

      fake.fallback(answer(JSON.stringify([{ op: 'renameEntity', e: 'E2', n: 'Guessed' }])));
      await typeApply();
      await dlg.getByRole('status').getByText(/matched_customer_id.*customer_id.*Which should I use/).or(review.getByRole('heading', { level: 3 })).first().waitFor();
      assert.ok(await review.isHidden() && await card.isHidden());
      assert.strictEqual(fake.count, 1, 'contradiction is caught even if the provider would guess');
      assert.deepStrictEqual(await snapshot(), before, 'clarification changes neither model nor Undo history');
      fake.script(answer('Ghost needs a relationship, but the customer rule is not stated.'));
      await question.fill('What is missing from Ghost?'); await question.press('Enter');
      await dlg.locator('.ai-answer').getByText('Ghost needs a relationship', { exact: false }).waitFor(); await button('Send').waitFor();
      const clarify = 'Which Customer key should Ghost reference?';
      fake.script(answer(JSON.stringify([{ clarify }])));
      await typeApply(); await dlg.locator('.ai-answer').getByText(clarify).waitFor();
      assert.strictEqual((await preview()).request.mode, 'propose');
      assert.deepStrictEqual(await snapshot(), before);

      const coherent = 'Create logical Ghost (physical ghost, customer schema), ghost_id BIGINT PK. Sales Order receives a nullable ghost_id FK.';
      const askAgain = async () => {
        const replies = dlg.locator('.ai-answer').getByText(coherent);
        const next = replies.nth(await replies.count());
        fake.script(answer(coherent)); await question.fill('Recommend only the Ghost and Sales Order link.');
        await question.press('Enter'); await next.waitFor(); await button('Send').waitFor();
      };
      await askAgain(); await shot('answer');
      fake.script(hang()); await typeApply();
      for (let i = 0; i < 160 && fake.count < 5; i++) await page.waitForTimeout(50);
      assert.strictEqual(fake.count, 5); await press('Stop');
      assert.strictEqual(await question.inputValue(), apply);
      assert.ok(await card.isHidden());

      const omitted = 'Physical schema selection is not supported.';
      fake.script(answer(JSON.stringify([{ omitted }, { op: 'addEntity', ref: 'ghost', n: 'Ghost' },
        { op: 'addAttr', e: 'ghost', ref: 'id', n: 'ghost_id', t: 'BIGINT', pk: true }, { op: 'addRel', p: 'ghost', c: 'E1', opt: true }])));
      await typeApply();
      const accept = review.getByRole('button', { name: 'Accept all (one undo step)' });
      await accept.waitFor(); await review.getByText(`Metis's note: ${omitted}`).waitFor();
      assert.equal(await review.getByText(/^Not included:/).count(), 0);
      const proposal = await preview();
      assert.ok(proposal.result.body.includes(coherent));
      assert.deepStrictEqual(fake.requests.at(-1).body, Buffer.from(proposal.result.body));
      assert.deepStrictEqual(await snapshot(), before);
      await accept.click(); await dlg.getByText('Proposed changes: applied.').waitFor();
      assert.deepStrictEqual(await page.evaluate(() => {
        const g = M.e.find(e => e.n === 'Ghost'), fk = M.e[0].a.find(a => a.fk), rel = M.r.find(r => r.id === fk.fk.rel);
        return [hi, g.a[0].n, g.a[0].t, g.a[0].pk, fk.n, fk.fk.ref === g.a[0].id, rel.opt, rel.p === g.id, rel.c === M.e[0].id];
      }), [before[1] + 1, 'ghost_id', 'BIGINT', true, 'ghost_id', true, true, true, true]);
      await shot('applied');
      await page.locator('#qat').getByRole('button', { name: 'Undo' }).click();
      assert.deepStrictEqual(await page.evaluate(() => [M.e.map(e => e.n), M.r.length, hi]), [['Sales Order', 'Customer'], 0, before[1]]);

      await askAgain(); const count = fake.count;
      await page.evaluate(() => { M.e[0].n = 'Revised order'; commit(); });
      const afterEdit = await snapshot();
      await typeApply(); await dlg.getByText('The model changed since that suggestion.', { exact: false }).waitFor();
      assert.strictEqual(fake.count, count);
      assert.ok(await review.isHidden());
      assert.deepStrictEqual(await snapshot(), afterEdit);
    } finally { await app.close(); await fake.close(); }
  });

  for (const [width, height] of [[1280, 800], [800, 600]]) test(`ai chat: selected recommendations at ${width}x${height}`, async () => {
    const fake = await createProvider(), ud = tmp();
    fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
    const { app, page } = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1' } });
    try {
      await stub(app, 'showMessageBox', { response: 1 });
      await app.evaluate(({ BrowserWindow }, [w, h]) => {
        const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setMinimumSize(w, h); win.setContentSize(w, h);
      }, [width, height]);
      await until(page, () => !!document.getElementById('ai-ask'));
      await page.evaluate(async () => {
        await api.ai.enable(); await api.ai.acceptTerms('local');
        M.e.push({ id: 't1', n: 'Sales Order', a: [{ id: 'c1', n: 'order_id', t: 'INT', pk: true },
          { id: 'c2', n: 'ghost_id', t: 'BIGINT', nn: true }], ak: [{ id: 'uk', n: 'uk_sales_ghost', cols: ['c2'] }], x: 40, y: 40 },
        { id: 't2', n: 'Order Status', a: [{ id: 'c3', n: 'status_id', t: 'INT', pk: true },
          { id: 'c4', n: 'ghost_id', t: 'INT' }], x: 300, y: 40 });
        M.r.push({ id: 'r3', no: 3, p: 't2', c: 't1', card: '1:N', opt: true, vp: 'classifies', vc: 'has' });
        commit();
      });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const preview = await trackAiPreviews(app);
      const dlg = page.locator('#ai-chat'), question = dlg.getByLabel('Question');
      const card = dlg.getByRole('heading', { name: 'Check before sending' });
      const review = page.locator('#ai-review'), accept = review.getByRole('button', { name: 'Accept all (one undo step)' });
      const snapshot = () => page.evaluate(() => [snap(), hi]);
      const salesFile = path.join(ud, 'selected-sales.erm');
      const saveSales = async () => {
        await stub(app, 'showSaveDialog', { canceled: false, filePath: salesFile });
        assert.strictEqual(await page.evaluate(() => doSave()), true);
        await until(page, f => cur === f && !dirty, salesFile);
        return fs.readFileSync(salesFile);
      };
      const savedBefore = await saveSales();
      const before = await snapshot();
      const reopenSales = async (name, expected) => {
        const reopen = path.join(ud, `${name}.erm`);
        fs.copyFileSync(salesFile, reopen);
        await stub(app, 'showOpenDialog', { canceled: false, filePaths: [reopen] });
        await page.evaluate(() => doOpen());
        await until(page, file => cur === file, reopen);
        assert.deepStrictEqual(await page.evaluate(() => [M.e, M.r]), [expected.e, expected.r]);
        await page.evaluate(() => closeDocs([curDoc]));
        await until(page, file => cur === file, salesFile);
      };
      const advice = '**C1 — Sales Order, description:**\n"A submitted sale."\n**C2 — Sales Order.ghost_id, logical rename**\n“Ghost Order Marker” (physical name unchanged). If this is external, use “External Marker” instead.\n**C3 — Order Status, definition:**\n"The order lifecycle stage."\n**C4 — R3 verb phrases:** places / is placed by.\n- C5: Which glossary definition should we use?\n- Alternative to C2: Create a Ghost entity instead.\nTo review selected edits, say Apply C1 or C3.';
      const ask = async (text = 'How should I improve the model?', reply = advice) => {
        const replies = dlg.locator('.ai-answer').getByText(reply.split('\n').at(-1).replace(/^[-*]\s+/, ''), { exact: false });
        const next = replies.nth(await replies.count());
        fake.script(answer(reply)); await question.fill(text); await question.press('Enter');
        await next.waitFor();
        await until(page, () => !document.querySelector('#ai-chat textarea').readOnly);
      };
      await require('../helpers').chooseLocal(dlg, 'synthetic-model');
      fake.script(answer(JSON.stringify([{ clarify: 'Which attributes should a loan have?' }])));
      await question.fill('Build a model for library loans'); await question.press('Enter');
      await dlg.getByText('Which attributes should a loan have?').waitFor();
      assert.equal(fake.count, 1);
      assert.equal(await card.count(), 0);
      assert.strictEqual((await preview()).request.mode, 'propose');
      await ask();
      assert.strictEqual((await preview()).request.mode, 'ask');
      assert.deepStrictEqual(await snapshot(), before);
      const submit = async (text, response, history = 'C5: Which glossary definition') => {
        const sent = fake.count;
        fake.script(answer(JSON.stringify(response))); await question.fill(text); await question.press('Enter');
        await until(page, () => !document.querySelector('#ai-chat textarea').readOnly || !!document.querySelector('#ai-review[open]'));
        const request = await preview();
        assert.strictEqual(request.request.mode, 'propose', text);
        assert.ok(request.result.body.includes(history));
        assert.equal(fake.count, sent + 1, text);
        assert.equal(await card.count(), 0);
      };
      const noteOnly = 'Use the relationship editor for this change.';
      const mixedNote = 'The relationship editor can help.\nNo edits were proposed.';
      const noChangeParagraphs = async (text, note, ops = []) => {
        await submit(text, [{ omitted: note }, ...ops], 'C4 — R3 verb phrases');
        const reply = dlg.locator('.ai-answer').filter({ hasText: note.split('\n')[0] });
        await reply.waitFor();
        await until(page, () => !document.querySelector('#ai-chat textarea').readOnly);
        assert.ok(await review.isHidden());
        assert.deepStrictEqual(await snapshot(), before);
        if (process.env.AI_SHOTS) await reply.screenshot({ path: `${process.env.AI_SHOTS}/${text.replaceAll(' ', '-')}-${width}.png` });
        return reply.locator('p').allInnerTexts();
      };
      const noteParagraphs = await noChangeParagraphs('Apply C5', noteOnly);
      await ask('What changes do you recommend?', advice.replace('Which glossary definition should we use?', 'Add a glossary definition.'));
      const mixedParagraphs = await noChangeParagraphs('Apply C4 and C5', mixedNote, [{ op: 'addEntity', n: 'Glossary', item: 'C5' }]);
      assert.deepStrictEqual([noteParagraphs, mixedParagraphs], [
        [`Metis's note: ${noteOnly}`],
        [`Metis's note: ${mixedNote}`, 'Not included: C4 verb phrases for R3. Chat cannot edit verb phrases; use the relationship editor.',
          'Not included: C5: name the structural change directly to review it.'],
      ]);
      await ask();
      const descs = [{ op: 'setEntityDesc', e: 'E1', d: 'A submitted sale.' },
        { op: 'setEntityDesc', e: 'E2', d: 'The order lifecycle stage.' }];
      const omitted = 'C4: R3 verb phrases (use the relationship editor).';
      const assistantNote = 'The Sales Order description is included.';
      const selected = [{ ...descs[0], item: 'C1' }, { ...descs[1], item: 'C3' }, { op: 'renameAttr', a: 'E1.2', n: 'Ghost Order Marker', item: 'C2' }];
      const applySelected = 'Apply C1 to C4. Keep physical names and keys unchanged.';
      const applied = dlg.getByText('Proposed changes: applied.', { exact: true });
      const acceptNext = async () => {
        const next = applied.nth(await applied.count());
        await accept.click(); await next.waitFor();
      };
      await submit(applySelected, [{ omitted: assistantNote }, ...selected]);
      await accept.waitFor();
      await review.getByText('Not included: C2 offers more than one name. Say which name to use, for example: Rename ghost_id to External Marker.', { exact: true }).waitFor();
      if (process.env.AI_SHOTS) await review.screenshot({ path: `${process.env.AI_SHOTS}/selected-ambiguous-${width}.png` });
      assert.deepStrictEqual(await snapshot(), before);
      await acceptNext();
      const descriptionsOnly = JSON.parse(before[0]);
      descriptionsOnly.e[0].d = descs[0].d; descriptionsOnly.e[1].d = descs[1].d;
      assert.deepStrictEqual(await snapshot(), [JSON.stringify(descriptionsOnly), before[1] + 1]);
      await page.locator('#qat').getByRole('button', { name: 'Undo' }).click();
      assert.deepStrictEqual(await snapshot(), before);

      await ask('What changes do you recommend?', advice.replace(' If this is external, use “External Marker” instead.', ''));
      await submit(applySelected, [{ omitted: assistantNote }, ...selected]);
      await accept.waitFor();
      if (process.env.AI_SHOTS) await review.screenshot({ path: `${process.env.AI_SHOTS}/review-note-${width}.png` });
      await review.getByText(`Metis's note: ${assistantNote}`, { exact: true }).waitFor({ timeout: 3000 });
      await review.getByText('Not included: C4 verb phrases for R3. Chat cannot edit verb phrases; use the relationship editor.', { exact: true }).waitFor({ timeout: 3000 });
      assert.equal(await review.getByText(`Not included: ${assistantNote}`, { exact: false }).count(), 0);
      assert.deepStrictEqual(await snapshot(), before);
      await acceptNext();
      const [after, history] = await snapshot(), expected = JSON.parse(before[0]);
      expected.e[0].d = descs[0].d; expected.e[1].d = descs[1].d;
      Object.assign(expected.e[0].a[1], { n: 'Ghost Order Marker', pn: 'ghost_id' });
      assert.deepStrictEqual(JSON.parse(after), expected);
      assert.strictEqual(history, before[1] + 1);
      const saved = JSON.parse(await saveSales());
      assert.deepStrictEqual(saved.e, expected.e);
      assert.deepStrictEqual(saved.r, expected.r);
      await page.locator('#qat').getByRole('button', { name: 'Undo' }).click();
      assert.deepStrictEqual(await snapshot(), before);
      assert.deepStrictEqual(await saveSales(), savedBefore);

      const replaceRename = text => advice.replace(/^\*\*C2[^\n]*\n“Ghost Order Marker”.*$/m, text);
      const heading = 'C2: Sales Order.ghost_id, logical rename';
      const alternative = 'External Marker';
      const proposed = `${heading} → Proposed logical name: *Ghost Order Marker* (physical name unchanged).`;
      await ask('What changes do you recommend?', replaceRename(`${proposed}\nAssumption: this identifies an external order. If it is a legacy duplicate, name it “Legacy Order Id” instead.`));
      const multilineNote = `${assistantNote}\nThe rename is still open.`;
      await submit('Apply C1 to C4. Keep physical names and keys unchanged.', [{ omitted: multilineNote }, ...selected]);
      await accept.waitFor();
      const held = (await review.locator('.ai-omissions').allTextContents()).join('\n');
      assert.match(held, /Not included: C4 verb phrases for R3[^\n]*\nNot included: C2 offers more than one name.*Legacy Order Id/);
      assert.ok(!held.includes(assistantNote));
      const note = review.locator('p').filter({ hasText: /^Metis's note:/ });
      assert.equal(await note.innerText({ timeout: 3000 }), `Metis's note: ${multilineNote}`);
      if (process.env.AI_SHOTS) await review.screenshot({ path: `${process.env.AI_SHOTS}/sales-review-${width}.png` });
      assert.deepStrictEqual(await snapshot(), before);
      await review.getByRole('button', { name: 'Reject', exact: true }).click();
      assert.deepStrictEqual(await saveSales(), savedBefore);
      const choices = [
        `${heading}\n“Ghost Order Marker” (physical name unchanged). If this is external, use “${alternative}” instead.`,
        `${heading}\n“Ghost Order Marker” (physical name unchanged) or “${alternative}”.`,
        `${heading}\n“Ghost Order Marker”\nor “${alternative}”.`,
        `${heading}\n“Ghost Order Marker” (or “${alternative}”).`,
        `${heading}\n“Ghost Order Marker” — or “${alternative}”.`,
        `${heading}\n“Ghost Order Marker” **or** “${alternative}”.`,
        `${heading}\n“Ghost Order Marker”\n(physical name unchanged) or “${alternative}”.`,
        `${proposed}\n- **Or** *${alternative}*.`,
        `${heading}\nSuggested logical name: Ghost Order Marker, **or** “${alternative}”.`,
        `${heading}\n“Ghost Order Marker” (recommended, or “${alternative}”).`,
        `${heading}\n“Ghost Order Marker” and/or “${alternative}”.`,
        `${heading}\n“Ghost Order Marker” _or_ “${alternative}”.`,
        `${heading}\nSuggested logical name: “Ghost Order Marker” (recommended).\n- Alternative name: “${alternative}”.`,
        ...['Option B: rename to', 'Second choice:'].map(label =>
          `${heading}\nSuggested logical name: “Ghost Order Marker” (recommended).\n- ${label} “${alternative}”.`),
        `${heading}\nSuggested logical name: “Ghost Order Marker”\n- Physical name: \`ghost_id\`\n- Or “${alternative}”.`,
        ...['and', '*and*', '***or***', '*and*/*or*'].map(joiner => `${heading}\n“Ghost Order Marker” ${joiner} “${alternative}”.`),
        `${heading}\nSuggested logical name: Ghost Order Marker (recommended or ${alternative}).`,
        `${heading}\n“Ghost Order Marker”, or keep the current name.`,
      ];
      for (const choice of choices) {
        const example = /recommended or|keep the current name/.test(choice) ? '.' : ', for example: Rename ghost_id to External Marker.';
        const notices = dlg.getByText(`C2 offers more than one name, so nothing was opened for review. Your model has not changed. Say which name to use${example}`, { exact: true });
        for (const n of [selected[2].n, alternative]) {
          await ask('What changes do you recommend?', replaceRename(choice));
          const next = notices.nth(await notices.count());
          await submit('Apply C2 only', [{ ...selected[2], n }]);
          await next.or(accept).first().waitFor({ timeout: 4000 }).catch(error => {
            throw new Error(`${choice} (${n}): ${error.message}`);
          });
          assert.ok(await review.isHidden(), `${choice} (${n})`);
          await next.waitFor({ timeout: 3000 });
          assert.deepStrictEqual(await snapshot(), before);
          assert.deepStrictEqual(fs.readFileSync(salesFile), savedBefore);
        }
        assert.deepStrictEqual(await saveSales(), savedBefore);
      }

      for (const single of [`${heading}\n“Ghost Order Marker”.`, `${heading}\n**Ghost Order Marker**.`,
        '**C2 — Logical rename of Sales Order.ghost_id:** logical name "Ghost Order Marker", physical name unchanged.',
        `${heading}\nSuggested logical name: *Ghost Order Marker*.`, proposed]) {
        await ask('What changes do you recommend?', replaceRename(single));
        await submit('Apply C2 only', [selected[2]]);
        await accept.waitFor({ timeout: 5000 }).catch(async error => {
          throw new Error(`${single}: ${(await dlg.innerText()).slice(-500)}`, { cause: error });
        });
        assert.deepStrictEqual(await snapshot(), before);
        if (single === proposed) {
          await accept.click();
          await until(page, () => M.e[0].a[1].n === 'Ghost Order Marker');
          const renamed = JSON.parse(before[0]);
          Object.assign(renamed.e[0].a[1], { n: 'Ghost Order Marker', pn: 'ghost_id' });
          assert.deepStrictEqual(JSON.parse((await snapshot())[0]), renamed);
          assert.deepStrictEqual(JSON.parse(await saveSales()).e, renamed.e);
          await page.locator('#qat').getByRole('button', { name: 'Undo' }).click();
          assert.deepStrictEqual(await saveSales(), savedBefore);
        } else {
          await page.keyboard.press('Escape'); await review.waitFor({ state: 'detached' });
        }
        assert.deepStrictEqual(await snapshot(), before);
      }

      const trailing = ['Alternatively, I can draft descriptions.', '**Choose one:**\n- Draft descriptions.\n- Explain indexes.'];
      for (const [i, tail] of trailing.entries()) {
        await ask('What changes do you recommend?', `${proposed}\n\n${tail}`);
        await submit('Apply C2 only', [selected[2]], tail.split('\n').at(-1));
        await accept.waitFor({ timeout: 5000 });
        assert.deepStrictEqual(await snapshot(), before);
        await accept.click();
        await until(page, () => M.e[0].a[1].n === 'Ghost Order Marker');
        const renamed = JSON.parse(before[0]);
        Object.assign(renamed.e[0].a[1], { n: 'Ghost Order Marker', pn: 'ghost_id' });
        const [current, step] = await snapshot();
        assert.deepStrictEqual(JSON.parse(current), renamed);
        assert.equal(step, before[1] + 1);
        assert.deepStrictEqual(JSON.parse(await saveSales()), { ...JSON.parse(savedBefore), e: renamed.e });
        await reopenSales(`selected-rename-${i}`, renamed);
        await page.locator('#qat').getByRole('button', { name: 'Undo' }).click();
        assert.deepStrictEqual(await snapshot(), before);
        assert.deepStrictEqual(await saveSales(), savedBefore);
        await page.evaluate(() => CMDS.askAssistant());
      }

      for (const wording of ['Verb phrases on R3', 'Verb-phrases on R3', 'R3: vp: places, vc: is placed by']) {
        await ask('What changes do you recommend?', advice.replace('R3 verb phrases', wording));
        await submit('Apply C1 and C4', [selected[0]]);
        await accept.waitFor();
        await review.getByText('Not included: C4 verb phrases for R3. Chat cannot edit verb phrases; use the relationship editor.', { exact: true }).waitFor({ timeout: 3000 });
        assert.equal(await review.getByText(/^Metis's note:/).count(), 0);
        assert.deepStrictEqual(await snapshot(), before);
        await accept.click(); await review.waitFor({ state: 'detached' });
        await until(page, () => M.e[0].d === 'A submitted sale.');
        const expected = JSON.parse(before[0]);
        expected.e[0].d = selected[0].d;
        assert.deepStrictEqual(JSON.parse((await snapshot())[0]), expected);
        assert.deepStrictEqual(JSON.parse(await saveSales()).r, expected.r);
        await page.locator('#qat').getByRole('button', { name: 'Undo' }).click();
        assert.deepStrictEqual(await snapshot(), before);
        assert.deepStrictEqual(await saveSales(), savedBefore);
      }
      await ask('What other changes do you recommend?', advice.replace('**C1 —', '**C9 —'));
      await submit('Apply C1 only', [selected[0]]);
      await dlg.getByText('Could not match C1 to the advice, so nothing was opened for review. Your model has not changed. Say which table or column to change, and how.', { exact: true }).waitFor({ timeout: 3000 });
      assert.ok(await review.isHidden());
      assert.deepStrictEqual(await snapshot(), before);

      await ask();
      const refine = 'Change of plan. Keep ghost_id unchanged. Apply only C3 to Order Status. Leave everything else alone.';
      await submit(refine, [descs[1], { op: 'renameAttr', a: 'E1.2', n: selected[2].n }]);
      await dlg.getByText('The reply changed more than you selected', { exact: false }).waitFor({ timeout: 3000 });
      assert.ok(await review.isHidden());
      assert.deepStrictEqual(await snapshot(), before);
      await submit(refine, [descs[1]]);
      await accept.waitFor(); await review.getByText(descs[1].d).waitFor();
      await page.keyboard.press('Escape'); await review.waitFor({ state: 'detached' });
      assert.deepStrictEqual(await snapshot(), before);
      await ask();
      await submit('Apply only C1, the Sales Order description. Do not make any other changes.', [selected[0]]);
      await accept.waitFor(); await page.keyboard.press('Escape'); await review.waitFor({ state: 'detached' });
      fake.script(answer(JSON.stringify([{ ...descs[0], d: 'Orders recorded at checkout' }])));
      await question.fill('Set the Sales Order table description to "Orders recorded at checkout".'); await question.press('Enter');
      assert.strictEqual((await preview()).request.mode, 'propose');
      await accept.waitFor(); await review.getByText('Orders recorded at checkout').waitFor();
      await page.keyboard.press('Escape'); await review.waitFor({ state: 'detached' });
      await ask();
      await submit('Apply C1 only', [{ ...descs[1], item: 'C3' }]);
      const beyond = dlg.getByText('The reply changed more than you selected', { exact: false });
      await beyond.waitFor();
      assert.ok(await review.isHidden());
      assert.deepStrictEqual(await snapshot(), before);
      await submit('Apply C1 only', [{ ...selected[2], item: 'C1' }]);
      await beyond.waitFor({ timeout: 3000 });
      assert.ok(await review.isHidden());
      await submit('Apply C2', [{ ...selected[2], a: 'E2.2' }]);
      await beyond.waitFor({ timeout: 3000 });
      assert.ok(await review.isHidden());
      await submit('Apply 1 and 3', selected.slice(0, 2));
      await accept.waitFor(); await page.keyboard.press('Escape'); await dlg.getByText('Proposed changes: rejected.').last().waitFor();
      assert.deepStrictEqual(await snapshot(), before);
      await ask();
      const unresolved = `${omitted} C5: glossary definition is undecided. C2 or a new Ghost entity: choose one.`;
      await submit('Apply this recommendation please', [{ omitted: unresolved }, ...descs]);
      await accept.waitFor(); await review.getByText(`Metis's note: ${unresolved}`).waitFor();
      await page.keyboard.press('Escape'); await dlg.getByText('Proposed changes: rejected.').last().waitFor();
      assert.deepStrictEqual(await snapshot(), before);
      await ask('What designs could work?', 'Option A: keep the marker. Option B: create a separate Ghost entity.');
      await ask('What is the trade-off?', 'A separate entity would require an extra join.');
      await submit('Apply this.', [{ op: 'addEntity', ref: 'ghost', n: 'Ghost' }]);
      await dlg.getByText('Which alternative should I use?', { exact: false }).waitFor();
      assert.ok(await review.isHidden());
      await ask();
      await ask('Drop C2 and keep ghost_id. Leave the glossary for later.', 'C1: Describe Sales Order as a submitted sale.');
      assert.strictEqual((await preview()).request.mode, 'ask');
      await ask('How about descriptions only?', 'C2 would keep the marker. C3 would document Order Status.');
      await submit('Apply C3', [selected[1]]); await accept.waitFor();
      await page.keyboard.press('Escape'); await review.waitFor({ state: 'detached' });
      await ask('What else could improve it?', 'C1: Describe Sales Order as a submitted sale.\nC2: Add a separate Ghost entity.');
      await submit('Apply C1 and C2', [selected[0], { op: 'addEntity', ref: 'ghost', n: 'Ghost', item: 'C2' }]);
      await accept.waitFor(); await review.getByText(/Not included: C2/).waitFor();
      await page.keyboard.press('Escape'); await review.waitFor({ state: 'detached' });
      await ask('Forget the Ghost entity. Why would keeping the marker work?', 'It identifies test orders without creating a separate entity.');
      const count = fake.count;
      await question.fill('Apply this recommendation please'); await question.press('Enter');
      await dlg.getByText('Which recommendation should I apply?', { exact: false }).waitFor();
      assert.strictEqual(fake.count, count);
      assert.deepStrictEqual(await snapshot(), before);

      const columns = 'C1: Add nullable order_date DATE to Sales Order.\nC2: Add nullable status VARCHAR(20) to Sales Order.';
      const dateColumn = { op: 'addAttr', e: 'E1', ref: 'd', n: 'order_date', t: 'DATE', nn: false };
      const statusColumn = { ...dateColumn, ref: 's', n: 'status', t: 'VARCHAR(20)' };
      for (const [one, two] of [[{ ...dateColumn, item: 'C1' }, { ...statusColumn, item: 'C2' }], [dateColumn, statusColumn]]) {
        await ask('What changes do you recommend?', one.item ? columns : columns.replace('nullable order_date DATE', 'order_date (DATE, nullable)'));
        const refusal = beyond.nth(await beyond.count());
        await submit('Apply C1 only.', [one, two], 'C2: Add nullable status VARCHAR(20) to Sales Order.');
        await refusal.or(accept).first().waitFor();
        assert.ok(await review.isHidden());
        assert.deepStrictEqual(await snapshot(), before);
        assert.deepStrictEqual(await saveSales(), savedBefore);

        const applied = dlg.getByText('Proposed changes: applied.');
        const nextApplied = applied.nth(await applied.count());
        await submit('Apply C1 only.', [one], 'C2: Add nullable status VARCHAR(20) to Sales Order.');
        await accept.waitFor({ timeout: 5000 });
        const row = review.getByRole('row', { name: /Add attribute order_date/ });
        assert.match(await row.innerText(), /type: DATE\s+primary key: false\s+not null: false/);
        assert.equal(await review.locator('tr.lvl3').count(), 1);
        assert.deepStrictEqual(await snapshot(), before);
        await accept.click(); await nextApplied.waitFor();
        const [current, step] = await snapshot(), actual = JSON.parse(current);
        const column = actual.e[0].a.splice(actual.e[0].a.findIndex(a => a.n === 'order_date'), 1)[0];
        const { id, ...fields } = column;
        assert.ok(id); assert.deepStrictEqual(fields, { n: 'order_date', t: 'DATE', pk: false, nn: false });
        assert.deepStrictEqual(actual, JSON.parse(before[0]));
        assert.equal(step, before[1] + 1);
        const onDisk = await saveSales(), savedColumn = JSON.parse(onDisk);
        const acceptedModel = JSON.parse(current);
        assert.deepStrictEqual(savedColumn, { ...JSON.parse(savedBefore), e: acceptedModel.e });
        await reopenSales(`order-date-${one.item ?? 'untagged'}`, acceptedModel);
        await page.locator('#qat').getByRole('button', { name: 'Undo' }).click();
        assert.deepStrictEqual(await snapshot(), before);
        assert.deepStrictEqual(await saveSales(), savedBefore);
        await page.evaluate(() => CMDS.askAssistant());
      }

      await page.click('#rtabs [data-tab=home]'); await page.click('#bar .rp.on [data-cmd=new]'); await page.click('#nm-ok');
      await until(page, () => docs.length === 2 && M.e.length === 0);
      await page.evaluate(() => CMDS.askAssistant());
      await require('../helpers').chooseLocal(dlg, 'synthetic-model');
      await ask('Compare a single loan ledger with separate Book and Loan tables. Advice only.', 'Option A: Loan Ledger.\nOption B: Book and Loan.');
      await ask('I changed my mind from A. One copy per title. Build option B only. Every Loan must reference one Book. Use integer primary keys.',
        '- C1 Member: integer id primary key.\n- C2 Book: integer surrogate book_id primary key; ISBN as the natural alternate key, not null, unique.\n- C3 Loan: integer loan_id primary key; book_id integer foreign key to Book, not null; due_on DATE — I assume nullable.\nOne question: store borrowers as text?');
      const blank = await snapshot();
      const book = { op: 'addEntity', ref: 'book', n: 'Book', item: 'C2' };
      const bookKey = { op: 'addAttr', e: 'book', ref: 'bk', n: 'book_id', t: 'INTEGER', pk: true, item: 'C2' };
      const request = 'Build C1 and C2 only. No MEMBER table. Store borrower details as text on Loan.';
      await submit(request, [book, bookKey], 'C1 Member');
      await dlg.getByText('You selected a table you also asked to leave out.', { exact: false }).waitFor({ timeout: 3000 });
      assert.ok(await review.isHidden()); assert.deepStrictEqual(await snapshot(), blank);
      const buildRequest = `${request.replace('C1 and C2', 'C2 and C3')} Include ISBN, Title and Author on Book and due_on DATE on Loan. Use integer primary keys. Every Loan must reference one Book.`;
      const date = { op: 'addAttr', e: 'loan', ref: 'due', n: 'due_on', t: 'DATE' };
      const buildProposal = [
        { op: 'omitted', d: 'The alternate key is not editable here.' },
        book, bookKey, { op: 'addEntity', ref: 'loan', n: 'Loan', item: 'C3' },
        ...['ISBN', 'Title', 'Author'].map(n => ({ op: 'addAttr', e: 'book', ref: n, n, t: 'TEXT', nn: n === 'ISBN' })),
        { op: 'addAttr', e: 'loan', ref: 'lk', n: 'loan_id', t: 'INTEGER', pk: true, item: 'C3' },
        { op: 'addAttr', e: 'loan', ref: 'b', n: 'borrower_details', t: 'TEXT', item: 'C3' },
        { op: 'addRel', p: 'book', c: 'loan', item: 'C3' },
      ];
      const typeRefusal = beyond.nth(await beyond.count());
      await submit(buildRequest, [...buildProposal, date, { op: 'addEntity', ref: 'member', n: 'Member', item: 'C1' }], 'C1 Member');
      await dlg.getByText(/tried to change Member, which you did not select/).waitFor();
      assert.ok(await review.isHidden()); assert.deepStrictEqual(await snapshot(), blank);
      await submit(buildRequest, [...buildProposal, { ...date, t: 'TEXT' }], 'C1 Member');
      await typeRefusal.waitFor(); assert.ok(await review.isHidden()); assert.deepStrictEqual(await snapshot(), blank);
      await submit(buildRequest, [...buildProposal, date], 'C1 Member');
      await accept.waitFor(); assert.deepStrictEqual(await snapshot(), blank);
      await review.getByText("Metis's note: The alternate key is not editable here.").waitFor();
      await accept.click(); await dlg.getByText('Proposed changes: applied.').waitFor();
      const built = await page.evaluate(() => [M.e.map(e => e.n), M.r.map(r => [r.p === M.e[0].id, r.c === M.e[1].id, r.card, r.opt]),
        M.e[1].a.map(a => [a.n, type(M, a), a.fk?.ref === M.e[0].a[0].id]), hi]);
      assert.deepStrictEqual(built, [['Book', 'Loan'], [[true, true, '1:N', false]],
        [['loan_id', 'INTEGER', false], ['borrower_details', 'TEXT', false], ['due_on', 'DATE', false], ['book_id', 'INTEGER', true]], blank[1] + 1], JSON.stringify(built));
      assert.strictEqual(await page.evaluate(() => !!M.e[1].a.find(a => a.n === 'borrower_details').nn), false);
      assert.deepStrictEqual(await page.evaluate(() => M.e[0].a.slice(1).map(a => [a.n, type(M, a), a.nn])),
        ['ISBN', 'Title', 'Author'].map(n => [n, 'TEXT', n === 'ISBN']));
      await page.locator('#qat').getByRole('button', { name: 'Undo' }).click();
      assert.deepStrictEqual(await page.evaluate(() => [M.e.length, M.r.length, hi]), [0, 0, blank[1]]);

      const library = 'C1: BOOK\n- book_id INTEGER pk\n- isbn TEXT nn\n- title TEXT\n- author TEXT\nC2: LOAN\n- loan_id INTEGER pk\n- loaned_on DATE nn\n- due_on DATE nn\n- returned_on DATE nullable\nC3: MEMBER\n- member_private_on DATE';
      await page.evaluate(() => CMDS.askAssistant());
      await ask('Compare the library designs. Advice only.', `Review open — changes pending.\n${library}`);
      const prose = dlg.locator('.ai-answer').filter({ hasText: 'Review open — changes pending.' }).last();
      assert.match(await prose.innerText(), /^Metis\s+Review open/);
      if (process.env.AI_SHOTS) await prose.screenshot({ path: `${process.env.AI_SHOTS}/library-prose-${width}.png` });
      assert.ok(await review.isHidden());
      const clarification = 'Name only. Build C1 and C2 only now. No MEMBER table. Use borrower_name text on Loan. Include ISBN, Title and Author, all three dates, integer primary keys and the mandatory Loan to Book foreign key.';
      const displayed = library.replace('C3: MEMBER\n- member_private_on DATE', '- borrower_name TEXT, nn\nC3: Choose one open loan rule');
      await submit(clarification, [{ clarify: `${displayed}\nIs the due date independent?` }], 'C3: MEMBER');
      await dlg.getByText('Is the due date independent?', { exact: true }).waitFor();
      const final = 'Due date is independent. Leave the open loan rule unenforced. Apply C1 and C2 only to the diagram now. No Member. No further questions. Show the changes for Review.';
      const requireName = 'Require borrower_name TEXT NOT NULL on Loan.';
      const allowNull = 'Use borrower_name TEXT nullable on Loan.';
      const recovery = `Send your whole request again with “${requireName}” or “${allowNull}” Remove anything else in it that says or asks whether borrower_name is required or optional.`;
      const dateFields = ['loaned_on', 'due_on', 'returned_on'].map(n => ({ op: 'addAttr', e: 'loan', t: 'DATE', ref: n, n, nn: n !== 'returned_on' }));
      const clarified = [...buildProposal.slice(1).map(({ item, ...op }) => op.op !== 'addAttr' ? op
        : op.n === 'borrower_details' ? { ...op, n: 'borrower_name', nn: true } : { ...op, n: op.n.toLowerCase() }), ...dateFields];
      const libraryFile = path.join(ud, 'selected-library.erm');
      await stub(app, 'showSaveDialog', { canceled: false, filePath: libraryFile });
      assert.strictEqual(await page.evaluate(() => doSave()), true);
      const blankBytes = fs.readFileSync(libraryFile), clarifiedBefore = await snapshot();
      const undoBefore = await page.evaluate(() => hist.slice());
      const assertLibraryUnchanged = async () => {
        assert.deepStrictEqual(await snapshot(), clarifiedBefore);
        assert.deepStrictEqual(await page.evaluate(() => hist.slice()), undoBefore);
        assert.strictEqual(await page.evaluate(() => doSave()), true);
        assert.deepStrictEqual(fs.readFileSync(libraryFile), blankBytes);
        assert.deepStrictEqual(fs.readFileSync(salesFile), savedBefore);
      };
      const refusal = dlg.getByRole('status').filter({ hasText: 'Your model has not changed.' });
      const priorClarification = 'Use borrower_name text on Loan';
      for (const [column, qualified] of [['title', 'Book.title'], ['due_on', 'Loan.due_on']]) {
        await submit(final, clarified.filter(op => op.n !== column), priorClarification);
        await refusal.waitFor({ timeout: 5000 });
        assert.strictEqual(await refusal.innerText(), `The reply is missing ${qualified}, so nothing was opened for review. Your model has not changed. Ask again with that field.`);
        if (process.env.AI_SHOTS) await refusal.screenshot({ path: `${process.env.AI_SHOTS}/library-missing-${column}-${width}.png` });
        assert.ok(await review.isHidden());
        await assertLibraryUnchanged();
      }
      const nullable = clarified.map(op => op.n === 'borrower_name' ? { ...op, nn: false } : op);
      await submit(`${final} ${requireName}`, nullable, priorClarification);
      await refusal.or(accept).first().waitFor({ timeout: 5000 });
      assert.ok(await review.isHidden(), 'A nullable Loan.borrower_name opened Review despite the final NOT NULL requirement');
      assert.strictEqual(await refusal.innerText(), `The reply did not match your required or optional choice for Loan.borrower_name, so nothing was opened for review. Your model has not changed. ${recovery}`);
      await assertLibraryUnchanged();

      await submit(`${final} Should borrower_name be mandatory?`, clarified, priorClarification);
      await refusal.waitFor();
      assert.strictEqual(await refusal.innerText(), `Should Loan.borrower_name be required or optional? Nothing was opened for review. Your model has not changed. ${recovery}`);
      assert.ok(await review.isHidden());
      await assertLibraryUnchanged();
      if (process.env.AI_SHOTS) await refusal.screenshot({ path: `${process.env.AI_SHOTS}/library-choice-${width}.png` });

      const borrowerRow = review.getByRole('row', { name: /Add attribute borrower_name/ });
      await submit(`${final} ${allowNull}`, nullable, priorClarification);
      await accept.or(refusal).first().waitFor();
      assert.ok(await accept.isVisible(), `Nullable retry: ${await dlg.innerText()}`);
      assert.match(await borrowerRow.innerText(), /type: TEXT\s+primary key: false\s+not null: false/);
      await review.getByRole('button', { name: 'Reject', exact: true }).click();
      await dlg.getByText('Proposed changes: rejected.').last().waitFor();
      await assertLibraryUnchanged();

      // A conflicting request, then only what the message says: drop the other wording, keep one quoted sentence.
      const conflicting = 'Should borrower_name be mandatory?';
      for (const [choice, proposal, notNull] of [[0, clarified, true], [1, nullable, false]]) {
        await ask('Compare the library designs. Advice only.', library);
        await submit(clarification, [{ clarify: `${displayed}\nIs the due date independent?` }], 'C3: MEMBER');
        await dlg.getByText('Is the due date independent?', { exact: true }).last().waitFor();
        await submit(`${final} ${conflicting}`, proposal, priorClarification);
        await refusal.waitFor();
        const shown = await refusal.innerText();
        assert.ok(shown.endsWith(recovery), shown);
        assert.ok(await review.isHidden());
        const sentence = [...shown.matchAll(/“([^”]+)”/g)][choice][1];
        await submit(`${final} ${sentence}`, proposal, priorClarification);
        await accept.or(refusal).first().waitFor();
        assert.ok(await accept.isVisible(), `Retry with ${sentence}: ${await dlg.innerText()}`);
        assert.match(await borrowerRow.innerText(), new RegExp(`not null: ${notNull}`));
        await review.getByRole('button', { name: 'Reject', exact: true }).click();
        await dlg.getByText('Proposed changes: rejected.').last().waitFor();
        await assertLibraryUnchanged();
      }

      await ask('Compare the library designs. Advice only.', library);
      const pendingName = displayed.replace('borrower_name TEXT, nn', 'borrower_name TEXT, nn\nPlease confirm if it must be filled in.');
      await submit(clarification, [{ clarify: `${pendingName}\nShould the due date be stored independently?` }], 'C3: MEMBER');
      await dlg.getByText('Should the due date be stored independently?', { exact: true }).waitFor();
      for (const [choice, proposal, followup] of [[requireName, clarified, 'should it be filled in?'],
        [allowNull, nullable, 'is it required or optional?']]) {
        await submit(`${final} ${choice} Actually, ${followup}`, proposal, priorClarification);
        await refusal.or(accept).first().waitFor({ timeout: 5000 });
        assert.ok(await review.isHidden());
        assert.match(await refusal.innerText(), /^Should Loan\.borrower_name be required or optional\?/);
        await assertLibraryUnchanged();
      }
      await submit(`For the borrower’s name, yes, it must be filled in. ${final}`, clarified, priorClarification);
      await accept.waitFor({ timeout: 5000 }).catch(async error => {
        throw new Error(`Required retry: ${await dlg.getByRole('status').allTextContents()}`, { cause: error });
      });
      assert.match(await borrowerRow.innerText(), /type: TEXT\s+primary key: false\s+not null: true/);
      assert.deepStrictEqual(await snapshot(), clarifiedBefore);
      await accept.click(); await until(page, () => M.r.length === 1);
      const [accepted, libraryStep] = await snapshot();
      assert.strictEqual(libraryStep, clarifiedBefore[1] + 1);
      const { e: tables, r: links } = JSON.parse(accepted);
      assert.deepStrictEqual(tables.map(e => e.n), ['Book', 'Loan']);
      assert.strictEqual(links.length, 1);
      const [savedBook, savedLoan] = tables, [savedLink] = links;
      assert.deepStrictEqual(savedBook.a.map(a => a.n), ['book_id', 'isbn', 'title', 'author']);
      assert.deepStrictEqual(savedBook.a.filter(a => a.pk).map(a => [a.n, a.t]), [['book_id', 'INTEGER']]);
      assert.strictEqual(savedBook.a[1].nn, true);
      assert.deepStrictEqual(savedLoan.a.map(a => a.n), ['loan_id', 'borrower_name', 'loaned_on', 'due_on', 'returned_on', 'book_id']);
      assert.deepStrictEqual(savedLoan.a.filter(a => a.pk).map(a => [a.n, a.t]), [['loan_id', 'INTEGER']]);
      assert.deepStrictEqual(savedLoan.a.slice(1, 5).map(a => [a.t, a.nn]), [['TEXT', true], ['DATE', true], ['DATE', true], ['DATE', false]]);
      assert.deepStrictEqual([savedLink.p, savedLink.c, savedLink.card, savedLink.opt], [savedBook.id, savedLoan.id, '1:N', false]);
      assert.deepStrictEqual(savedLoan.a.filter(a => a.fk).map(a => [a.n, a.fk.rel, a.fk.ref]), [['book_id', savedLink.id, savedBook.a[0].id]]);
      assert.strictEqual(await page.evaluate(() => doSave()), true);
      const librarySaved = JSON.parse(fs.readFileSync(libraryFile));
      assert.deepStrictEqual([librarySaved.e, librarySaved.r], [tables, links]);
      assert.deepStrictEqual(fs.readFileSync(salesFile), savedBefore);
      await page.locator('#qat').getByRole('button', { name: 'Undo' }).click();
      assert.deepStrictEqual(await page.evaluate(() => [M.e.length, M.r.length, hi]), [0, 0, clarifiedBefore[1]]);
    } finally { await app.close(); await fake.close(); }
  });

  test('ai chat: an accepted new table lands in free space and existing tables stay put', async () => {
    const fake = await createProvider(), ud = tmp();
    fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
    const { app, page } = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1' } });
    try {
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      await page.evaluate(async () => {
        await api.ai.enable(); await api.ai.acceptTerms('local');
        M.e.push({ id: 't1', n: 'Customer', a: [{ id: 'c1', n: 'customer_id', t: 'INT', pk: true }], x: 60, y: 40 }); commit();
      });
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.evaluate(() => {
        if ($('ctxbar').hasAttribute('data-off')) CMDS.toggleCtxBar();
        sel = 't1'; fit(); V.tx += 240; draw(); // The dock clips the proposed table at 150%.
      });
      const before = await page.evaluate(() => snap()), steps = await page.evaluate(() => hi);
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const dlg = page.locator('#ai-chat'), press = name => dlg.getByRole('button', { name, exact: true }).click();
      await require('../helpers').chooseLocal(dlg, 'synthetic-model');
      fake.script(answer(JSON.stringify([{ op: 'addEntity', ref: 'p', n: 'Product' },
        { op: 'addAttr', e: 'p', ref: 'id', n: 'product_id', t: 'INT', pk: true }])));
      await dlg.getByLabel('Question').fill('Add Product');
      await press('Send');
      await page.locator('#ai-review').getByRole('button', { name: 'Accept all (one undo step)' }).click();
      await dlg.getByText('Changes applied.').waitFor();
      const [a, b] = await page.evaluate(() => M.e.map(e => {
        const { left, right, top, bottom } = cv.querySelector(`g[data-e="${e.id}"] > rect.box`).getBoundingClientRect();
        return { left, right, top, bottom };
      }));
      assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, 'Product overlaps Customer');
      assert.deepStrictEqual(await page.evaluate(() => [M.e[0].x, M.e[0].y, hi]), [60, 40, steps + 1]);
      const canvas = await page.evaluate(() => cv.getBoundingClientRect().toJSON());
      assert.ok(b.left >= canvas.left && b.right <= canvas.right && b.top >= canvas.top && b.bottom <= canvas.bottom, 'Product clipped by the docked canvas');
      assert.strictEqual(canvas.right - b.right, 24, 'pan just enough to clear the dock');
      assert.strictEqual(await page.evaluate(() => sel), 't1');
      assert.ok(await page.locator('#ctxbar').isVisible(), 'selection toolbar follows Customer after the pan');
      assert.strictEqual(await page.evaluate(() => V.s), 1.5);
      if (process.env.AI_SHOTS) await page.screenshot({ path: `${process.env.AI_SHOTS}/accepted.png` });
      await page.locator('#qat').getByRole('button', { name: 'Undo' }).click();
      if (process.env.AI_SHOTS) await page.screenshot({ path: `${process.env.AI_SHOTS}/undone.png` });
      assert.doesNotMatch(await dlg.innerText(), /Changes applied|One Undo restores/);
      const model = s => ({ ...JSON.parse(s), seq: 0 }); // undo never hands an id out again
      assert.deepStrictEqual(model(await page.evaluate(() => snap())), model(before));
      await page.locator('#qat').getByRole('button', { name: 'Redo' }).click();
      assert.strictEqual(await page.evaluate(() => M.e[1].n), 'Product');
      assert.doesNotMatch(await dlg.innerText(), /Changes applied|One Undo restores/);
    } finally { await app.close(); await fake.close(); }
  });
};
