const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, tmp, until } = require('../helpers');
const { createProvider, assertOnlyModelDiscovery, answer, status } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai terms renewal T-20: same version stays accepted, updated terms block the next question', async () => {
    const ud = tmp(), fake = await createProvider(), file = path.join(ud, 'options.json');
    const checked = new Date().toISOString().slice(0, 10), sourceUrl = 'https://example.invalid/local-terms';
    const terms = version => ({ version, checked, sourceUrl, text: `Synthetic training rule ${version}.\nSynthetic retention rule ${version}.` });
    const saved = () => JSON.parse(fs.readFileSync(file, 'utf8'))['ai.terms'].local;
    let app;
    try {
      fs.writeFileSync(file, JSON.stringify({ 'ai.localPort': fake.port, 'ai.localModel': 'synthetic-model' }));
      const start = async version => {
        const { app: launched, page } = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud, ER_TEST_LOCAL_TERMS: JSON.stringify(terms(version)) } });
        app = launched;
        page.setDefaultTimeout(5000);
        await app.evaluate(({ dialog }, hold) => {
          process.__termsPrompts = [];
          dialog.showMessageBox = async (_window, { message, detail, buttons }) => {
            if (!message.startsWith('Accept the data terms')) return { response: 1 };
            process.__termsPrompts.push({ message, detail, buttons });
            return hold ? new Promise(resolve => { process.__resolveTerms = response => resolve({ response }); }) : { response: 1 };
          };
        }, version === 42);
        await until(page, () => !!document.getElementById('ai-ask'));
        return page;
      };
      const prompts = () => app.evaluate(() => process.__termsPrompts);
      const expectCard = (card, version) => assert.deepEqual(card, { message: 'Accept the data terms for local?',
        detail: `${terms(version).text}\nChecked ${checked}: ${sourceUrl}`, buttons: ['Cancel', 'Accept'] });
      const openChat = async page => {
        await page.evaluate(() => { M.name = 'Terms test'; });
        await page.keyboard.press('F1'); await page.click('#ai-ask');
        const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
        const question = chat.getByLabel('Question');
        const card = chat.getByRole('heading', { name: 'Check before sending' });
        await chat.getByLabel('Model name').fill('synthetic-model');
        return { chat, button, question, card };
      };
      const expectTraffic = count => {
        assert.equal(fake.count, count, 'requests at loopback provider');
        assert.equal(fake.connections.length, count, 'connections to loopback provider');
      };
      const send = async ({ chat, button, card }, question, reply, count) => {
        await card.waitFor();
        const exact = await chat.getByLabel('Exact request').textContent();
        assert.ok(exact.includes(question));
        expectTraffic(count - 1);
        fake.script(answer(reply));
        await button('Send').click();
        await chat.getByText(reply, { exact: true }).waitFor();
        expectTraffic(count);
        const { method, url, body } = fake.requests.at(-1);
        assert.deepEqual([method, url, body], ['POST', '/v1/chat/completions', Buffer.from(exact)]);
      };
      // Within the approved scope one press sends; the exact request is read afterwards.
      const sendApproved = async ({ chat, button, card }, question, reply, count) => {
        expectTraffic(count - 1);
        fake.script(answer(reply));
        await button('Send').click();
        await chat.getByText(reply, { exact: true }).waitFor();
        expectTraffic(count);
        assert.equal(await card.count(), 0);
        await button('What was sent').click();
        const exact = await chat.getByLabel('Exact request').textContent();
        assert.ok(exact.includes(question));
        assert.deepEqual(fake.requests.at(-1).body, Buffer.from(exact));
      };
      let page = await start(41);
      const setup = page.locator('#ai-dlg');
      await page.keyboard.press('F1'); await page.click('#ai-open');
      await setup.getByRole('button', { name: 'Local', exact: true }).click();
      await setup.getByText(terms(41).text, { exact: true }).waitFor();
      expectTraffic(0);
      fake.script(status(200, { data: [] }));
      await setup.getByRole('button', { name: 'Continue', exact: true }).click();
      await setup.getByText('Data terms accepted for the local model.', { exact: true }).waitFor();
      await setup.getByText('No local model found', { exact: true }).waitFor();
      assertOnlyModelDiscovery(fake);
      await setup.getByRole('button', { name: 'Close', exact: true }).click();
      const initial = saved();
      assert.deepEqual(initial, { version: 41, ts: new Date(initial.ts).toISOString() });
      expectCard((await prompts())[0], 41);
      const original = await openChat(page);
      for (const [index, question] of ['What is in this model?', 'Which entities are listed?'].entries()) {
        await original.question.fill(question);
        if (index) await sendApproved(original, question, `Synthetic answer ${index}.`, index + 2);
        else {
          await original.button('Send').click();
          await send(original, question, `Synthetic answer ${index}.`, index + 2);
        }
        assert.equal((await prompts()).length, 1, 'acknowledged version does not prompt again');
        assert.deepEqual(saved(), initial);
      }
      console.log('T-20 unchanged: v41 card shown once, one bodyless lookup, two exact explicit Sends; acknowledgement unchanged.');
      await app.close(); app = undefined;

      page = await start(42);
      const updated = await openChat(page), next = 'What changed since the last question?';
      await updated.question.fill(next);
      const waitForCard = async n => {
        for (let i = 0; i < 30; i++) {
          const seen = await prompts();
          if (seen.length >= n) { assert.equal(seen.length, n); return seen[n - 1]; }
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        assert.fail(`Expected v42 terms card ${n}; chat said: ${await updated.chat.getByRole('status').allTextContents()}`);
      };
      const confirm = response => app.evaluate((_electron, reply) => process.__resolveTerms(reply), response);
      await updated.button('Send').click();
      expectCard(await waitForCard(1), 42);
      expectTraffic(3);
      assert.equal(await updated.card.count(), 0);
      assert.equal(await updated.button('Send').isEnabled(), false, 'nothing to press while the terms card is open');
      assert.deepEqual(saved(), initial);
      await confirm(0);
      await updated.chat.getByText('Not confirmed.', { exact: true }).waitFor();
      assert.equal(await updated.question.inputValue(), next);
      assert.equal(await updated.card.count(), 0);
      assert.deepEqual(saved(), initial);
      expectTraffic(3);
      await updated.button('Send').click();
      expectCard(await waitForCard(2), 42);
      expectTraffic(3);
      await confirm(1);
      await updated.card.waitFor();
      const renewed = saved();
      assert.deepEqual(renewed, { version: 42, ts: new Date(renewed.ts).toISOString() });
      await send(updated, next, 'Synthetic answer after renewal.', 4);
      console.log('T-20 changed: v42 card showed new training, retention, source and date; 0 new connections while pending, after Cancel, or after Accept until explicit Send; v42 saved, third Send matched preview.');
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  });
};