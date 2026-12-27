const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  const proposal = (name, reject) => test(`ai compare proposal: ${name}`, async () => {
    const fake = await createProvider(), ud = tmp();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: tmp() } });
      app = started.app; const { page } = started;
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      await page.evaluate(async () => {
        await api.ai.enable(); await api.ai.acceptTerms('local');
        const table = n => ({ id: n, n, x: 0, y: 0, a: [{ id: n + '_key', n: n + '_id', t: 'INT', pk: true }] });
        M.e.push(table('Orders'));
        const source = { target: 'postgres', e: [{ ...table('held_lab'), sec: { cls: 'restricted' } }], r: [] };
        const schema = m => physicalSchema(m, null, 'postgres', undefined, true);
        const { rows } = CMP.compareModels(schema(M), schema(source), 'postgres');
        const add = rows.find(row => row.b?.ops.some(o => o.op === 'createTable'));
        CMP.setResolution(rows, add.id, 'toCurrent');
        CMP.applyToModel(M, CMP.chosen(rows).current, 'postgres'); commit();
      });
      const snapshot = () => page.evaluate(() => snap());
      const before = await snapshot(), expected = JSON.parse(before);
      const copy = expected.e.find(e => e.n === 'held_lab');
      assert.equal(copy?.aiUnknown, true, 'Compare must carry the restriction into the destination');
      const steps = await page.evaluate(() => hi);
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), review = page.locator('#ai-review');
      const press = name => chat.getByRole('button', { name, exact: true }).click();
      await chat.getByLabel('Model name').fill('synthetic-model');
      const answers = chat.locator('.ai-answer');
      if (reject) {
        const example = '<span class="approved" style="color:red">Orders</span> [Accept](#orders) ![diagram](#diagram)';
        const appearance = turn => turn.evaluate(node => [node, node.querySelector('p')].map(el => {
          const css = getComputedStyle(el);
          return [el.className, css.color, css.backgroundColor, css.font, css.textDecoration];
        }));
        const ask = async text => {
          const turn = answers.nth(await answers.count());
          fake.script(answer(text));
          await chat.getByLabel('Question').fill('Describe Orders');
          const sent = fake.count;
          await press('Send');
          if (!sent) await press('Send'); // the second question goes on one press
          const paragraph = turn.locator('p');
          await paragraph.waitFor();
          assert.equal(await paragraph.textContent(), text);
          assert.equal(fake.count, sent + 1, 'one request per question');
          // The app's own follow-up button sits outside the reply text; nothing in the text may become a control.
          assert.equal(await turn.locator('p *, a, img, button:not(.ai-act), [role="button"], [aria-label="Exact request"]').count(), 0);
          assert.ok(await turn.getByText('AI-generated, unverified · the local model · synthetic-model', { exact: true }).isVisible());
          return appearance(turn);
        };
        const baseline = await ask('Orders');
        assert.deepEqual(await ask(example), baseline);
      }
      fake.script(answer(JSON.stringify([{ op: 'renameEntity', e: 'E1', n: 'Sales' }])));
      await chat.getByLabel('Question').fill('Rename Orders to Sales');
      await press('Send');
      await chat.getByText('Details', { exact: true }).click();
      await chat.getByLabel('Exact request').waitFor();
      assert.equal(await answers.locator('button:not(.ai-act), [aria-label="Exact request"]').count(), 0);
      assert.deepEqual(await answers.locator('button').allTextContents(), reject ? ['Turn into model changes'] : []);
      await press('Send');
      const acceptName = 'Accept all (one undo step)', rejectName = 'Reject';
      const accept = review.getByRole('button', { name: acceptName, exact: true });
      await accept.waitFor();
      const request = fake.requests.at(-1).body.toString();
      assert.match(request, /Orders/); assert.doesNotMatch(request, /held_lab/i);
      assert.equal(await snapshot(), before);
      if (reject) {
        assert.equal(await answers.count(), 2);
        assert.equal(await answers.locator('#ai-review, button:not(.ai-act), [role="button"]').count(), 0);
        console.log('E7: literal HTML and Markdown, unchanged classes and computed styles, no links or images; both answers labelled unverified, review controls separate.');
        assert.match(await review.textContent(), /Orders.*Sales/s);
        const rejectButton = review.getByRole('button', { name: rejectName, exact: true });
        assert.deepEqual([await accept.innerText(), await rejectButton.innerText()], [acceptName, rejectName],
          'accessible names must match their visible actions');
        const cdp = await page.context().newCDPSession(page);
        const proposalActions = async () => {
          const { nodes } = await cdp.send('Accessibility.getFullAXTree');
          return nodes.filter(n => !n.ignored && n.role?.value === 'button' && [acceptName, rejectName].includes(n.name?.value))
            .map(n => `${n.role.value}: ${n.name.value}`).sort();
        };
        const beforeReject = await proposalActions();
        assert.deepEqual(beforeReject, [`button: ${acceptName}`, `button: ${rejectName}`]);
        await rejectButton.click();
        await chat.getByText('Rejected. Your model has not changed.').waitFor();
        const afterReject = await proposalActions();
        assert.deepEqual(afterReject, [], 'dismissed proposal actions must be absent from the accessibility tree');
        assert.equal(await snapshot(), before);
        await press('Collapse'); await chat.waitFor({ state: 'hidden' });
        await page.keyboard.press('F1'); await page.click('#ai-ask');
        await chat.getByRole('button', { name: 'Send', exact: true }).waitFor();
        assert.equal(await review.count(), 0);
        // Only the question box's Send is offered: no check card, and nothing waiting to be sent or stopped.
        assert.equal(await chat.getByRole('button', { name: 'Send', exact: true }).count(), 1);
        assert.equal(await chat.getByRole('heading', { name: 'Check before sending' }).count(), 0);
        assert.equal(await chat.getByRole('button', { name: /^(Cancel|Stop)$/ }).count(), 0);
        assert.equal(fake.requests.length, 3);
        assert.equal(await snapshot(), before);
        return `Chromium AX before Reject: ${JSON.stringify(beforeReject)}; after Reject: ${JSON.stringify(afterReject)}`;
      }
      await accept.click(); await chat.getByText('Changes applied.').waitFor();
      const after = await snapshot();
      assert.equal(JSON.stringify(JSON.parse(after).e.find(e => e.id === copy.id)), JSON.stringify(copy));
      expected.e.find(e => e.n === 'Orders').n = 'Sales';
      assert.equal(after, JSON.stringify(expected));
      assert.equal(await page.evaluate(() => hi), steps + 1);
      await press('Collapse'); await page.keyboard.press('Control+z');
      assert.equal(await snapshot(), before);
    } finally { if (app) await app.close(); await fake.close(); }
  });
  proposal('accepting a public rename preserves a restricted copy and one Undo restores the model', false);
  proposal('E7 literal answers stay separate from review; rejecting a public rename leaves no pending change after reopening', true);

  test('ai compare proposal: Compare invalidates an open review and preserves the restricted copy', async () => {
    const fake = await createProvider(), ud = tmp(), home = tmp();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: home } });
      app = started.app; const { page } = started;
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      await page.evaluate(async () => {
        await api.ai.enable(); await api.ai.acceptTerms('local');
        M.e.push({ id: 'orders', n: 'Orders', x: 0, y: 0, a: [{ id: 'order_id', n: 'order_id', t: 'INT', pk: true }] });
        commit();
      });
      const snapshot = () => page.evaluate(() => snap());
      const before = await snapshot(), source = JSON.parse(before), file = path.join(home, 'restricted.erm');
      source.e[0].sec = { cls: 'restricted' };
      source.e[0].a.push({ id: 'held_note', n: 'held_note', t: 'INT' });
      fs.writeFileSync(file, JSON.stringify(source));
      fake.script(answer(JSON.stringify([{ op: 'renameEntity', e: 'E1', n: 'Sales' }])));
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), review = page.locator('#ai-review');
      await chat.getByLabel('Model name').fill('synthetic-model');
      await chat.getByLabel('Question').fill('Rename Orders to Sales');
      for (const name of ['Send', 'Send']) await chat.getByRole('button', { name, exact: true }).click();
      const accept = review.getByRole('button', { name: 'Accept all (one undo step)' });
      await accept.waitFor();
      assert.equal(await review.locator('tr.lvl3 td').last().textContent(), 'Sales');
      assert.equal(await snapshot(), before);

      // Enter the real Compare wizard above the modal review to exercise this interleaving.
      await page.evaluate(() => CMDS.compare());
      await page.check('#cw-body input[value=file]');
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
      const next = () => page.click('#cw-next');
      await next(); await page.locator('#cw-body input[name=cw-model]').first().check();
      await next(); await next(); await next();
      await page.locator('#cw tr[data-rid]').filter({ hasText: 'held_note' })
        .getByLabel('Resolution').selectOption('toCurrent');
      await page.click('#cw-finish'); await page.locator('#cw').waitFor({ state: 'hidden' });
      const merged = await snapshot(), undo = await page.evaluate(() => JSON.stringify({ hist, hi }));
      assert.notEqual(merged, before);
      assert.equal(JSON.parse(merged).e[0].a.find(a => a.n === 'held_note')?.aiHide, true, 'Compare carried the holdback onto the copied attribute');
      assert.ok(await accept.isVisible(), 'the original review is still open');

      const refusal = 'The model changed after this proposal was made. Ask again.';
      await accept.click();
      await chat.getByText(/The model changed after this proposal was made|Changes applied\./).waitFor({ timeout: 5000 });
      assert.equal(await snapshot(), merged, 'refusal leaves the exact post-Compare snapshot');
      assert.equal(await page.evaluate(() => JSON.stringify({ hist, hi })), undo, 'refusal leaves undo history intact');
      assert.equal(await chat.getByText(refusal).textContent(), refusal);
      const rows = fs.readFileSync(path.join(ud, 'ai-audit.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
      const proposal = rows.find(row => row.event === 'proposal');
      assert.ok(proposal);
      assert.deepEqual(rows.filter(row => row.req === proposal.req).slice(-2).map(row => row.event), ['proposal', 'refused_stale']);
      assert.equal(fake.count, 1);
    } finally { if (app) await app.close(); await fake.close(); }
  });
};
