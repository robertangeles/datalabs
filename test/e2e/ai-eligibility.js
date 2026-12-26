const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, tmp, until } = require('../helpers');

module.exports = test => {
  test('ai eligibility T-25: unverified terms block setup and IPC without changing saved consent', async () => {
    const ud = tmp(), file = path.join(ud, 'options.json');
    const card = (provider, verified) => ({ provider, verified, version: 42, checked: new Date().toISOString().slice(0, 10),
      text: 'Synthetic data terms', sourceUrl: 'https://example.invalid/terms' });
    const terms = { anthropic: card('anthropic', false), openai: card('openai', true) };
    const { app, page } = await launch(ud, { msgbox: [1], env: { HOME: ud, ARCHOS_AI_PREVIEW: '1', ER_TEST_CLOUD_TERMS: JSON.stringify(terms) } });
    try {
      page.setDefaultTimeout(5000);
      await until(page, () => !!document.getElementById('ai-open'));
      await page.keyboard.press('F1'); await page.click('#ai-open');
      const dlg = page.locator('#ai-dlg'), button = name => dlg.getByRole('button', { name, exact: true });
      await button('Cloud').click();
      const pick = dlg.getByLabel('Provider');
      assert.equal(await pick.locator('option[value="anthropic"]:enabled').count(), 0, 'unverified provider offered');
      assert.equal(await pick.inputValue(), 'openai', 'start on the next eligible provider');
      if (process.env.AI_SHOTS) await dlg.screenshot({ path: path.join(process.env.AI_SHOTS, 'eligibility.png') });
      await pick.selectOption('openai'); await button('Continue').click();
      await dlg.getByText('Data terms accepted for OpenAI. No connection was made.', { exact: true }).waitFor();
      const saved = () => JSON.parse(fs.readFileSync(file, 'utf8'))['ai.terms'], before = saved();
      assert.deepEqual(Object.keys(before), ['openai']);
      assert.equal(before.openai.version, 42);
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('anthropic')), { error: 'This provider is not available.' });
      assert.deepEqual(saved(), before);
      assert.deepEqual((await page.evaluate(() => api.optionsGet()))['ai.terms'], before);
      console.log('T-25: unverified option unavailable; eligible v42 accepted; IPC refused unverified route; saved and active terms unchanged.');
    } finally { await app.close(); }
  });
};