const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { PROVIDER_TERMS } = require('../../ai-providers');
const { launch, tmp, until } = require('../helpers');

module.exports = test => {
  for (const [provider, name, training] of [
    ['openai', 'OpenAI', 'OpenAI does not train on API inputs or outputs unless you opt in.'],
    ['openrouter', 'OpenRouter', 'OpenRouter routes requests to model providers. Their training and retention policies vary by endpoint.'],
  ]) test(`ai training consent T-24: ${name} leads with training terms and Cancel leaves no consent`, async () => {
    const ud = tmp();
    // Keep the real provider wording under test after its policy review date expires.
    const terms = { [provider]: { ...PROVIDER_TERMS[provider], checked: new Date().toISOString().slice(0, 10) } };
    const { app, page } = await launch(ud, { env: { HOME: ud, ARCHOS_AI_PREVIEW: '1',
      ARCHOS_AI_SINGLE_INSTALL: '0', ER_TEST_CLOUD_TERMS: JSON.stringify(terms) } });
    try {
      page.setDefaultTimeout(5000);
      await app.evaluate(({ dialog, net }, spyPath) => {
        const spy = process.mainModule.require(spyPath).install();
        spy.wrapElectronNet(net);
        process.__trainingConsent = { traffic: spy.log, dialogs: [] };
        dialog.showMessageBox = async (_window, { message, detail, buttons, cancelId }) => {
          process.__trainingConsent.dialogs.push({ message, detail, buttons, cancelId });
          return { response: message === 'Turn on AI Assistant?' ? buttons.indexOf('Turn on') : cancelId };
        };
      }, require.resolve('../ai-fakes/socket-spy'));
      await until(page, () => !!document.getElementById('ai-open'));
      await page.keyboard.press('F1'); await page.click('#ai-open');
      const dlg = page.locator('#ai-dlg'), button = name => dlg.getByRole('button', { name, exact: true });
      await button(name).click();
      const firstContent = dlg.getByRole('group', { name: 'Cloud data terms' }).locator('p').first();
      assert.equal((await firstContent.innerText()).split('\n')[0], training, 'first rendered content line');
      if (process.env.AI_SHOTS) await dlg.screenshot({ path: path.join(process.env.AI_SHOTS, `training-consent-${provider}.png`) });

      await button('Continue').click();
      await dlg.getByText(`AI Assistant is on, but the data terms for ${name} were not accepted.`, { exact: true }).waitFor();
      for (const id of ['google', 'meta']) assert.deepEqual(await page.evaluate(id => api.ai.acceptTerms(id), id), { error: 'This provider is not available.' });
      const { traffic, dialogs } = await app.evaluate(() => process.__trainingConsent);
      assert.deepEqual(dialogs.map(d => d.message), ['Turn on AI Assistant?', `Accept the data terms for ${provider}?`]);
      assert.equal(dialogs[1].detail.split('\n')[0], training, 'first native consent detail line');
      assert.equal(dialogs[1].buttons[dialogs[1].cancelId], 'Cancel');
      assert.deepEqual(traffic, [], 'no model request or connection attempted');
      assert.deepEqual((await page.evaluate(() => api.optionsGet()))['ai.terms'], {}, 'active consent still unset');
      const saved = JSON.parse(fs.readFileSync(path.join(ud, 'options.json'), 'utf8'));
      assert.deepEqual(saved['ai.terms'] ?? {}, {}, 'persisted consent still unset');
      console.log(`T-24 ${name}: ${training} Cancel: 0 network attempts; active and persisted consent unset.`);
    } finally { await app.close(); }
  });
};
