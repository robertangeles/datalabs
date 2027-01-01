// Guide me: one step at a time beside the diagram, with Next, Skip, Stop and Back. Preview launch only.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, trackAiPreviews, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai guide: a normal launch has no Guide me', async () => {
    const { app, page } = await launch(tmp());
    await page.keyboard.press('F1');
    assert.strictEqual(await page.locator('#ai-guide').count(), 0);
    await app.close();
  });

  for (const [width, height] of [[1280, 800], [800, 600]]) test(`ai guide: next, skip, stop and resume at ${width}x${height}`, async () => {
    const { app, page } = await launch(tmp(), { env: { ARCHOS_AI_PREVIEW: '1' } });
    await app.evaluate(({ BrowserWindow }, [w, h]) => {
      const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setMinimumSize(w, h); win.setContentSize(w, h);
    }, [width, height]);
    await until(page, () => !!document.getElementById('ai-guide'));
    const body = page.locator('#hc-body'), press = name => body.getByRole('button', { name, exact: true }).click();
    const step = n => body.getByText(`Guide me: step ${n} of 7`).waitFor();
    await page.keyboard.press('F1'); await page.click('#ai-guide'); await step(1);
    if (process.env.AI_SHOTS) await page.screenshot({ path: `${process.env.AI_SHOTS}/ai-guide-${width}.png` });
    assert.ok(await body.getByRole('button', { name: 'Back', exact: true }).isDisabled());
    await press('Next'); await body.getByText('Add at least two entities.').waitFor();
    const before = await page.evaluate(() => {
      M.e.push({ id: 't1', n: '<i id="bad">Customer</i>', a: [], x: 0, y: 0 }, { id: 't2', n: 'Book Order', a: [], x: 300, y: 0 }); return JSON.stringify(M);
    });
    await press('Next'); await step(2);
    await press('Next'); await body.getByText('No key yet: <i id="bad">Customer</i>, Book Order.').waitFor();
    assert.strictEqual(await page.locator('#hc-body #bad').count(), 0);
    await press('Stop'); assert.ok(await page.locator('#help').isHidden());
    await page.keyboard.press('F1'); await page.click('#ai-guide'); await step(2);
    await press('Back'); await step(1); await press('Next');
    for (let n = 2; n <= 7; n++) { await step(n); await press('Skip'); }
    await body.getByText('You reached the end of the guide').waitFor();
    await press('Start again'); await step(1);
    // The Help article starts it too, and the guide itself never changes the model.
    await page.click('#hc-back'); await body.getByRole('button', { name: /Guide me, step by step/ }).click();
    await press('Start or continue'); await step(1);
    assert.strictEqual(await page.evaluate(() => JSON.stringify(M)), before);
    await app.close();
  });

  test('ai guide: ask at a step, accept a suggestion from a business need, undo it', async () => {
    const fake = await createProvider(), ud = tmp();
    fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
    const { app, page } = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1' } });
    try {
      const capture = await trackAiPreviews(app);
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-guide'));
      await page.evaluate(async () => { await api.ai.enable(); await api.ai.acceptTerms('local'); });
      const body = page.locator('#hc-body'), dlg = page.locator('#ai-chat'), question = dlg.getByLabel('Question');
      const guide = name => body.getByRole('button', { name, exact: true }).click(), press = name => dlg.getByRole('button', { name, exact: true }).click();
      const returnToGuide = async () => { await press('Collapse'); await page.keyboard.press('F1'); await page.click('#ai-guide'); };
      const shot = async name => { if (process.env.AI_SHOTS) await page.screenshot({ path: `${process.env.AI_SHOTS}/ai-guide-${name}.png` }); };
      const before = await page.evaluate(() => snap());
      await page.keyboard.press('F1'); await page.click('#ai-guide');

      // Typed words survive Close, a change of button and a change of step; the starter text is not repeated
      const typed = 'We lend books. ';
      await guide('Ask about this step'); await question.press('Control+End'); await question.pressSequentially(typed); await returnToGuide();
      await guide('Suggest changes');
      assert.match(await question.inputValue(), /^I am on the step "Find the entities"\. Propose [^\n]*\nIn my own words: We lend books\. $/);
      await returnToGuide(); await guide('Skip'); await guide('Ask about this step');
      assert.match(await question.inputValue(), /^I am on the step "Give each entity a key"\. Look [^\n]*\nIn my own words: We lend books\. $/);
      // Words typed in front of the starter, inside it (also inside a word) and after it all survive, and the starter appears once
      await question.press('Control+Home'); await question.pressSequentially('I am new. ');
      await question.evaluate(q => { const at = q.value.indexOf('model and') + 3; q.setSelectionRange(at, at); }); await question.pressSequentially('XYZ');
      await returnToGuide(); await guide('Ask about this step');
      assert.match(await question.inputValue(), /^I am on the step "Give each entity a key"\. Look at my model and tell me what to do next\.\nIn my own words: I am new\. XYZ We lend books\. $/);
      // Part of the starter replaced: the starter may repeat, but no letter of the user's own words is lost
      const own = 'In my own shop we lend books to readers: adults and kids.';
      await question.press('Control+End'); await question.press('Shift+Home'); await question.pressSequentially(own);
      await returnToGuide(); await guide('Ask about this step');
      assert.ok((await question.inputValue()).endsWith(`next.\n${own}`), await question.inputValue());
      // An edit near the end of the starter, a deletion and an undo keep the words too
      await question.fill(''); await returnToGuide(); await guide('Ask about this step');
      await question.press('Control+End'); await question.press('ArrowLeft'); await question.press('ArrowLeft'); await question.pressSequentially(' (few)');
      await question.press('Control+End'); await question.pressSequentially('We lend toys'); await question.press('Backspace'); await question.press('Control+z'); await question.press('Control+Shift+z');
      await returnToGuide(); await guide('Ask about this step');
      assert.match(await question.inputValue(), /^I am on the step "Give each entity a key"\. Look [^\n]*\nIn my own words:  \(few\) We lend toy$/);
      // A rewritten starter is the user's text too, and an emptied box stays empty
      await question.fill('My own question'); await returnToGuide(); await guide('Back'); await guide('Ask about this step');
      assert.match(await question.inputValue(), /In my own words: My own question$/);
      await question.fill(''); await returnToGuide();
      // An unsent Review My Model question is not the user's words: closing puts their draft back
      await guide('Ask about this step'); await question.press('Control+End'); await question.pressSequentially(typed); await returnToGuide();
      await page.evaluate(() => CMDS.reviewModel()); await page.locator('#review-dlg').getByRole('button', { name: 'Ask the AI' }).click();
      assert.match(await question.inputValue(), /^Review this model/); await returnToGuide(); await guide('Ask about this step');
      assert.match(await question.inputValue(), /^I am on the step "Find the entities"[^\n]*\nIn my own words: We lend books\. $/);
      await question.fill(''); await returnToGuide();

      // Ask: the question names the step, the user adds the need, and the bytes shown are the bytes sent
      await guide('Ask about this step');
      assert.match(await question.inputValue(), /Find the entities/);
      await question.press('Control+End'); await question.pressSequentially('We sell books to customers.');
      const draft = await question.inputValue();
      await press('Collapse'); await dlg.waitFor({ state: 'hidden' });
      assert.strictEqual(await body.getByText('Guide me: step 1 of 7').isVisible(), false);
      await page.locator('#ai-chat-reopen').click();
      assert.strictEqual(await question.inputValue(), draft);
      await require('../helpers').chooseLocal(dlg, 'synthetic-model');
      const card = dlg.getByRole('heading', { name: 'Check before sending' });
      await require('./support/preview-local')(page);
      const { request, result: { body: shown } } = await capture();
      assert.equal(request.mode, 'ask');
      assert.match(shown, /Find the entities.*We sell books to customers\./);
      assert.strictEqual(fake.connections.length, 0); await shot('ask');
      fake.script(answer('Start with Customer and Book.'));
      await press('Send'); await dlg.getByText('Start with Customer and Book.').waitFor();
      assert.deepStrictEqual(fake.requests[0].body, Buffer.from(shown));
      await returnToGuide(); await body.getByText('Guide me: step 1 of 7').waitFor();

      // Suggest changes: reviewed, accepted, checked by Next, then undone in one step
      await guide('Suggest changes');
      fake.script(answer(JSON.stringify([{ op: 'addEntity', ref: 'c', n: 'Customer' }, { op: 'addAttr', e: 'c', ref: 'c1', n: 'Name', t: 'VARCHAR(80)' },
        { op: 'addEntity', ref: 'b', n: 'Book' }, { op: 'addAttr', e: 'b', ref: 'b1', n: 'Title', t: 'VARCHAR(200)' }])));
      await press('Send');
      const accept = page.locator('#ai-review').getByRole('button', { name: 'Accept all (one undo step)' });
      await accept.waitFor(); await shot('review');
      assert.equal(await card.count(), 0);
      assert.equal(fake.count, 2);
      assert.equal((await capture()).request.mode, 'propose');
      assert.strictEqual(await page.evaluate(() => snap()), before);
      await accept.click(); await dlg.getByText('Changes applied.').waitFor();
      assert.deepStrictEqual(await page.evaluate(() => M.e.map(e => e.n)), ['Customer', 'Book']);
      await returnToGuide(); await guide('Next'); await body.getByText('Guide me: step 2 of 7').waitFor(); await shot('step');
      await page.keyboard.press('Control+z');
      assert.deepStrictEqual(await page.evaluate(() => M.e), []);

      // Only the logical model can be changed; Skip and Stop still work
      await page.evaluate(() => { VIEW = 'physical'; });
      await guide('Suggest changes'); await body.getByText('Change Model level to Logical first.').waitFor();
      assert.ok(await dlg.isHidden());
      await guide('Skip'); await body.getByText('Guide me: step 3 of 7').waitFor();
      await guide('Stop'); assert.ok(await page.locator('#help').isHidden());
    } finally { await app.close(); await fake.close(); }
  });
};
