const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, trackAiPreviews, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai chat: prefaced advice never exposes plan bytes while streaming or after completion', async () => {
    const ud = tmp(), fake = await createProvider(), file = path.join(ud, 'sales.erm');
    let app, finish;
    try {
      fs.writeFileSync(file, JSON.stringify({ name: 'Sales', target: 'postgres', r: [], e: [
        { id: 'sales', n: 'Sales', x: 0, y: 0, a: [{ id: 'sid', n: 'sale_id', t: 'INT', pk: true }] },
      ] }));
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port, 'ai.localModel': 'synthetic-model' }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      const capture = await trackAiPreviews(app);
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
      await cmd(page, 'open'); await until(page, f => cur === f, file);
      await page.selectOption('#viewmode', 'logical'); await until(page, () => VIEW === 'logical');
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), send = chat.getByRole('button', { name: 'Send', exact: true });
      const question = chat.getByLabel('Question'), answers = chat.locator('.ai-answer');
      const snapshot = () => page.evaluate(() => snap());
      const before = await snapshot(), intro = 'Here are my recommendations:';
      const add = { op: 'addAttr', e: 'E1', ref: 'rec', n: 'recorded_on', t: 'DATE', nn: false };
      const json = JSON.stringify({ recommendations: [{ requires: [], operations: [add] }] });
      const split = json.indexOf('recorded_on');
      fake.script({ kind: 'stream', first: `${intro}\n${json.slice(0, split)}`, last: json.slice(split), paused: resume => { finish = resume; } });
      await question.fill('What improvements would you recommend?');
      await chat.evaluate(node => {
        node.dataset.rawPlanSeen = 'false';
        const scan = text => { if (text?.includes('"recommendations"') || text?.includes('"addAttr"')) node.dataset.rawPlanSeen = 'true'; };
        const observer = new MutationObserver(records => {
          scan(node.textContent);
          for (const record of records) for (const added of record.addedNodes) scan(added.textContent);
        });
        observer.observe(node, { childList: true, subtree: true });
      });
      await send.click();
      await answers.filter({ hasText: intro }).waitFor();
      assert.ok(finish, 'provider has not sent the end of the plan');
      assert.equal(await chat.getAttribute('data-raw-plan-seen'), 'false', 'the streaming prefix must hide every plan byte');
      assert.deepEqual(fake.requests[0].body, Buffer.from((await capture()).result.body));
      await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setContentSize(800, 600);
      });
      if (process.env.AI_SHOTS) await chat.screenshot({ path: path.join(process.env.AI_SHOTS, 'advice-stream-800.png') });
      finish();
      await answers.getByText('Improvement suggestions are unavailable. DataLabs could not read this reply.', { exact: true }).waitFor();
      await answers.getByText(/open Review My Model/).waitFor();
      assert.equal(await chat.getAttribute('data-raw-plan-seen'), 'false');
      assert.equal(fake.count, 1, 'an unreadable reply must not retry');
      assert.equal(await snapshot(), before);
      assert.equal(await page.locator('#ai-review').isVisible(), false);
      if (process.env.AI_SHOTS) await chat.screenshot({ path: path.join(process.env.AI_SHOTS, 'advice-unreadable-800.png') });
      fake.script(answer(JSON.stringify([add])));
      await question.fill('Update the model as per your recommendations.');
      await send.click();
      await send.waitFor();
      assert.equal(await page.locator('#ai-review').isVisible(), false, 'unreadable advice cannot ground a follow-up review');
      assert.equal(await snapshot(), before);
      assert.ok(fake.count <= 2, 'only the user can send another request');
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  });

  for (const [width, height] of [[1280, 800], [800, 600]]) test(`ai chat: Sales improvement advice at ${width}x${height}`, async () => {
    const ud = tmp(), fake = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port, 'ai.localModel': 'synthetic-model' }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud }, args: ['--force-device-scale-factor=1'] });
      app = started.app; const { page } = started;
      await app.evaluate(({ BrowserWindow }, [w, h]) => {
        const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setMinimumSize(w, h); win.setContentSize(w, h);
      }, [width, height]);
      const preview = await trackAiPreviews(app);
      await stub(app, 'showMessageBox', { response: 1 });
      await page.selectOption('#viewmode', 'logical');
      await page.evaluate(async () => {
        await api.ai.enable(); await api.ai.acceptTerms('local');
        M.e.push(...['Sales Order', 'Address', 'Customer', 'Ledger', 'Order Line'].map((n, i) => ({
          id: `table${i}`, n, a: [{ id: `key${i}`, n: 'id', t: 'INT', pk: true }], x: i * 60, y: 40,
        })));
        M.e[0].a.push({ id: 'receipt', n: 'receipt_number', t: 'TEXT' });
        commit();
      });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), question = chat.getByLabel('Question'), latest = chat.locator('.ai-answer').last();
      const review = page.locator('#ai-review'), accept = review.getByRole('button', { name: 'Accept all (one undo step)' });
      const snapshot = () => page.evaluate(() => [snap(), hi]);
      const field = () => page.evaluate(() => M.e[0].a.find(a => a.n === 'order_date') ?? null);
      let before = await snapshot();
      const recorded = 'C2: Add nullable order_date DATE to Sales Order';
      const add = { op: 'addAttr', e: 'E1', ref: 'date', n: 'order_date', t: 'DATE', nn: false };
      const good = { requires: [], operations: [add] }, invalid = { requires: [], operations: [{ op: 'PRIVATE_BAD_OP' }] };
      const send = async (text, response, mode = 'ask') => {
        const count = fake.count;
        fake.script(answer(response)); await question.fill(text); await question.press('Enter');
        await until(page, () => !document.querySelector('#ai-chat textarea').readOnly || !!document.querySelector('#ai-review[open]'));
        const checked = await preview();
        assert.deepEqual([checked.request.question, checked.request.mode], [text, mode]);
        assert.equal(fake.count, count + 1);
        assert.deepEqual(fake.requests.at(-1).body, Buffer.from(checked.result.body));
        assert.deepEqual(await snapshot(), before, 'no change before Accept');
      };
      const improve = async (text, bad, reason) => {
        await send(text, JSON.stringify({ recommendations: [bad, good] }));
        await latest.getByText(recorded, { exact: true }).waitFor();
        assert.match(await latest.innerText(), reason);
        assert.doesNotMatch(await latest.innerText(), /PRIVATE_BAD_OP|did not open Review|"operations"/);
        assert.deepEqual(await latest.locator('.ai-no-review').allTextContents(), ['Your model has not changed. To open Review, type “apply C2”.']);
        assert.equal(await review.isVisible(), false);
      };
      await improve('How can we improve this model', { operations: [add] }, /C1: Not included.*missing change details/);
      const countReply = 'Five entities: Address, Customer, Ledger, Order Line, Sales Order.';
      await send('How many entites do we have in this model?', countReply);
      assert.match(JSON.parse((await preview()).result.body).messages[0].content,
        /For a factual question \(counts, names, what exists\), give only the fact: no advice, heading or trade-off\./);
      assert.deepEqual(await latest.locator('p').allTextContents(), [countReply]);
      for (const action of ['Reject', 'Accept']) {
        await improve('How can we improve it', invalid, /C1: Not included.*not supported/);
        if (process.env.AI_SHOTS && action === 'Reject') await latest.screenshot({ path: path.join(process.env.AI_SHOTS, `sales-advice-${width}.png`) });
        await send('Apply C2.', JSON.stringify([{ apply: ['C2'] }]), 'propose');
        assert.match(await review.getByRole('row', { name: /Add attribute order_date/ }).innerText(), /type: DATE\s+primary key: false\s+not null: false/);
        assert.equal(await field(), null);
        if (action === 'Reject') {
          await review.getByRole('button', { name: 'Reject', exact: true }).click();
          await chat.getByText('Proposed changes: rejected.').waitFor();
          assert.deepEqual(await snapshot(), before);
        } else {
          await accept.click(); await chat.getByText('Proposed changes: applied.').waitFor();
          const { id, ...column } = await field();
          assert.deepEqual(column, { n: 'order_date', t: 'DATE', pk: false, nn: false });
          const [accepted, step] = await snapshot(), expected = JSON.parse(before[0]);
          expected.e[0].a.push({ id, ...column });
          assert.deepEqual([JSON.parse(accepted), step], [expected, before[1] + 1]);
          console.log(`Synthetic ${width}: Sales Order.order_date before Accept=null; after Accept=${JSON.stringify(column)}; 5 entities`);
          await page.locator('#qat').getByRole('button', { name: 'Undo' }).click();
          assert.deepEqual(await snapshot(), before);
        }
      }
      const rename = { op: 'renameEntity', e: 'E1', n: 'Orders' };
      const legacy = 'C1: Rename Sales Order to Orders.\nOnly rename if receipt_number is unique.';
      const replyLocally = async text => {
        const count = fake.count;
        await question.fill(text); await question.press('Enter');
        await until(page, () => !document.querySelector('#ai-chat textarea').readOnly || !!document.querySelector('#ai-review[open]'));
        assert.equal(fake.count, count, 'clarifying an exact rename must not send to the provider');
        assert.deepEqual(await snapshot(), before, 'only Accept can change the model');
      };
      const reject = async () => {
        const rejected = chat.getByText('Proposed changes: rejected.', { exact: true });
        const next = await rejected.count();
        await review.getByRole('button', { name: 'Reject', exact: true }).click();
        await rejected.nth(next).waitFor();
      };
      await send('What changes do you recommend?', legacy);
      await latest.getByText(/Only rename if receipt_number/).waitFor();
      await send('Apply C1.', JSON.stringify([rename]), 'propose');
      await latest.getByText(/Reply yes or no/).waitFor();
      assert.equal(await review.isVisible(), false);
      assert.match(await latest.innerText(), /receipt_number/);
      if (process.env.AI_SHOTS) await latest.screenshot({ path: path.join(process.env.AI_SHOTS, `key-clarification-${width}.png`) });
      await replyLocally('Yes.');
      await review.locator('.ai-omissions').getByText(/receipt_number/).waitFor();
      await reject();
      assert.deepEqual(await snapshot(), before);

      const key = { requires: [], operations: [{ op: 'addAlternateKey', e: 'E1', a: ['E1.2'] }] };
      for (const requires of [[1], []]) {
        await send('What changes do you recommend?', JSON.stringify({ recommendations: [key, { requires, operations: [rename] }] }));
        await latest.getByText(/Cannot add alternate key on Sales Order.receipt_number/).waitFor();
        await send('Apply C1 and C2.', JSON.stringify([{ apply: ['C1', 'C2'] }]), 'propose');
        if (requires.length) {
          await latest.getByText(/Requires C1/).waitFor();
          assert.equal(await review.isVisible(), false);
          continue;
        }
        await review.getByText(/Not included: C1: Cannot add alternate key on Sales Order.receipt_number/).waitFor();
        await review.getByRole('button', { name: 'Renames (1)' }).waitFor();
        assert.equal(await review.locator('.ai-omissions').count(), 1);
        const viewport = await page.evaluate(() => [innerWidth, innerHeight]);
        assert.deepEqual(viewport, [width, height]);
        if (process.env.AI_SHOTS) await review.screenshot({ path: path.join(process.env.AI_SHOTS, `key-review-${width}.png`) });
        await accept.click(); await chat.getByText('Proposed changes: applied.').last().waitFor();
        const expected = JSON.parse(before[0]); Object.assign(expected.e[0], { n: 'Orders', pn: 'Sales Order' });
        const [accepted, step] = await snapshot();
        assert.deepEqual([JSON.parse(accepted), step], [expected, before[1] + 1]);
        await page.locator('#qat').getByRole('button', { name: 'Undo' }).click();
        assert.deepEqual(await snapshot(), before);
        console.log(`Synthetic ${viewport.join('x')}: key disclosed before Accept; dependent Review held; clarification, Reject and Undo verified`);
      }

      await page.evaluate(() => {
        M.e[0].ak = [{ id: 'receipt-key', n: 'Receipt', cols: ['receipt'] }];
        commit();
      });
      before = await snapshot();
      const existing = JSON.parse(before[0]).e[0].ak;
      assert.equal(existing[0].cols[0], 'receipt');
      const selectLegacy = async (suffix, heading = 'Rename Sales Order to Orders') => {
        await send('What changes do you recommend?', `C1: ${heading}${suffix}`);
        await send('Apply C1.', JSON.stringify([rename]), 'propose');
      };
      const clear = ['', '.\nThe existing alternate key on receipt_number is preserved.', '.\nThe alternate key on receipt_number stays the same.',
        '.\nDo not change the existing alternate key.', '.\nThe existing alternate key on receipt_number is unaffected.'];
      for (const suffix of clear) {
        await selectLegacy(suffix);
        await review.getByRole('button', { name: 'Renames (1)' }).waitFor();
        assert.equal(await review.locator('.ai-omissions').count(), 0);
        await reject();
        assert.deepEqual(await snapshot(), before);
      }
      await send('Rename Sales Order to Orders.', JSON.stringify([rename]), 'propose');
      await reject();
      for (const [heading, yes] of [
        ['Rename "Sales Order" to "Orders"', 'Yes please.'],
        ['Rename the Sales Order table to Orders', 'Yes, please.'],
        ['Rename the table Sales Order to Orders', 'Yes.'],
      ]) {
        await selectLegacy('.', heading);
        assert.equal(await review.isVisible(), true, `${heading} should open Review without asking`);
        assert.equal(await review.locator('.ai-omissions').count(), 0);
        if (process.env.AI_SHOTS && yes === 'Yes.') await review.screenshot({ path: path.join(process.env.AI_SHOTS, `bare-table-review-${width}.png`) });
        await reject();
        await selectLegacy('.\nDo not rename until duplicates are removed.', heading);
        await latest.getByText(/Reply yes or no/).waitFor();
        assert.equal(await review.isVisible(), false);
        if (process.env.AI_SHOTS && yes === 'Yes please.') await latest.screenshot({ path: path.join(process.env.AI_SHOTS, `quoted-hold-${width}.png`) });
        await replyLocally(yes);
        await review.locator('.ai-omissions').getByText(/Do not rename until duplicates are removed/).waitFor();
        await reject();
      }
      const uncertain = [
        ...['Plural table names match the rest of your model.', 'This makes the name clearer.', 'This helps when reading reports.',
          'Orders is what users call it when they search.', 'Make receipt_number unique.', 'receipt_number should uniquely identify a sale.',
          'Add an alternate key on receipt_number.', 'Also create an alternate key on receipt_number.', 'Next, create an alternate key on receipt_number.',
          'Only rename after duplicates are removed.', 'Do not rename until duplicates are removed.', 'Proceed only if receipt_number contains no duplicates.',
          'First make receipt_number mandatory.', 'Prevent duplicate values in receipt_number.', 'This requires receipt_number to be free of duplicates.',
          'First delete the Legacy table.', 'Before renaming, remove receipt_number.', 'Do this only once receipt_number is filled in.',
          'Make receipt_number required.', 'Also add a created_at column.', 'Then add a created_at column.', 'receipt_number must identify each sale.'].map(line => `.\n${line}`),
        '\nThis makes the name clearer.', ' to match your naming standard.', ' after you delete the Legacy table.', ', provided receipt_number has no duplicates.',
      ];
      for (const suffix of uncertain) {
        await selectLegacy(suffix);
        await latest.getByText(/Reply yes or no/).waitFor();
        assert.equal(await review.isVisible(), false);
        await replyLocally('Yes.');
        assert.equal(await review.locator('.ai-omissions').count(), 1);
        await reject();
        assert.deepEqual(await snapshot(), before);
      }
      for (const [text, cancelled] of [['No thanks.', /Rename cancelled/], ['Yes, but only if it is unique.', /Type “Apply C1”/], ['Yes.', /no longer pending/]]) {
        await selectLegacy(uncertain[0]);
        await latest.getByText(/Reply yes or no/).waitFor();
        if (text === 'Yes.') {
          await page.evaluate(() => { M.e[1].n = 'Updated Address'; commit(); });
          await page.locator('#qat').getByRole('button', { name: 'Undo' }).click();
        }
        await replyLocally(text);
        await latest.getByText(cancelled).waitFor();
        assert.equal(await review.isVisible(), false);
        if (text.startsWith('Yes,')) {
          await send('Apply C1.', JSON.stringify([rename]), 'propose');
          await latest.getByText(/Reply yes or no/).waitFor();
          await replyLocally('No.');
        }
      }
      for (const [text, result, mode] of [['How many entities are there?', countReply, 'ask'], ['Rename Sales Order to Orders.', JSON.stringify([rename]), 'propose']]) {
        await selectLegacy(uncertain[0]);
        await latest.getByText(/Reply yes or no/).waitFor();
        await send(text, result, mode);
        if (mode === 'propose') await reject();
        else await latest.getByText(countReply, { exact: true }).waitFor();
      }
      await selectLegacy('.\n- Why: the table holds many orders.\nThe alternate key on receipt_number stays the same.');
      await latest.getByText(/Reply yes or no/).waitFor();
      await replyLocally('Yes.');
      await review.getByRole('button', { name: 'Renames (1)' }).waitFor();
      await review.locator('.ai-omissions').getByText(/the table holds many orders/).waitFor();
      assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight]), [width, height]);
      if (process.env.AI_SHOTS) await review.screenshot({ path: path.join(process.env.AI_SHOTS, `rename-review-${width}.png`) });
      await accept.click();
      await until(page, () => M.e[0].n === 'Orders');
      const expected = JSON.parse(before[0]); Object.assign(expected.e[0], { n: 'Orders', pn: 'Sales Order' });
      const [accepted, step] = await snapshot();
      assert.deepEqual([JSON.parse(accepted), step], [expected, before[1] + 1]);
      await page.locator('#qat').getByRole('button', { name: 'Undo' }).click();
      assert.deepEqual(await snapshot(), before);
      console.log(`Synthetic ${width}x${height}: ${clear.length + 3} clear controls and ${uncertain.length + 3} holds; polite replies, retry, new intents, stale reply, Reject, Accept and Undo verified`);
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  }, 120_000);
};
