const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, tmp, until } = require('../helpers');
const { PROVIDER_TERMS } = require('../../ai-providers');
const { disclosureVersion } = require('../../options-store');

module.exports = test => {
  if (process.platform !== 'linux') return;
  for (const installed of [true, false]) test(`ai install picker: ${installed ? 'four routed providers' : 'ordinary preview still offers OpenRouter'}`, async () => {
    const home = tmp(), stamp = version => ({ version, ts: new Date().toISOString() });
    const ids = ['anthropic', 'openai', 'google', 'xai', 'openrouter'];
    fs.writeFileSync(path.join(home, 'options.json'), JSON.stringify({ 'ai.on': true, 'ai.disclosure': stamp(disclosureVersion),
      'ai.terms': Object.fromEntries(ids.map(id => [id, stamp(PROVIDER_TERMS[id].version)])) }));
    const { app, page } = await launch(home, { env: { HOME: home, ARCHOS_AI_PREVIEW: '1', ARCHOS_AI_SINGLE_INSTALL: installed ? '1' : '0' } });
    try {
      const expected = ['Anthropic', 'OpenAI', 'Google', 'xAI', ...(!installed ? ['OpenRouter'] : [])];
      await until(page, () => !!document.getElementById('ai-open'));
      await page.keyboard.press('F1'); await page.click('#ai-open');
      const setup = page.locator('#ai-dlg');
      await setup.getByRole('button', { name: 'Cloud', exact: true }).click();
      assert.deepEqual(await setup.getByLabel('Provider').locator('option').allTextContents(), expected);
      await setup.getByRole('button', { name: 'Close', exact: true }).click();
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const picker = page.locator('#ai-chat').getByLabel('Provider');
      await picker.waitFor();
      assert.deepEqual(await picker.locator('option').allTextContents(), expected);
    } finally { await app.close(); }
  });
};
