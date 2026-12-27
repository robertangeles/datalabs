const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, until, cmd } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai Compare T-13: sensitive descriptions block Send until corrected', async () => {
    const ud = tmp(), dest = path.join(ud, 'dest.erm'), source = path.join(ud, 'source.erm');
    const entity = n => ({ id: n, n, pn: n, x: 0, y: 0, sec: { cls: 'public' }, a: [{ id: `${n}_key`, n: 'code', t: 'INT', pk: true }] });
    const write = (file, names) => fs.writeFileSync(file, JSON.stringify({ name: 'Fixture', target: 'postgres', e: names.map(entity), r: [] }));
    write(dest, ['Harbor']); write(source, ['Harbor', 'Orchard']);
    const fake = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dest] });
      await cmd(page, 'open'); await until(page, f => cur === f, dest);
      await page.selectOption('#viewmode', 'logical'); await until(page, () => VIEW === 'logical');
      assert.deepEqual(await page.evaluate(() => M.e.map(e => e.n)), ['Harbor']);
      await cmd(page, 'compare'); await page.check('#cw-body input[value=file]');
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [source] });
      const next = () => page.click('#cw-next');
      await next(); await page.locator('#cw-body input[name=cw-model]').first().check();
      await next(); await next(); await next(); await until(page, () => cw.page === 'results');
      await page.selectOption('#cw-setall', 'toCurrent');
      await stub(app, 'showMessageBox', { response: 0 });
      await page.click('#cw-finish'); await page.locator('#cw').waitFor({ state: 'hidden' });
      await until(page, () => !!document.getElementById('ai-ask'));
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      await chat.getByLabel('Model name').fill('synthetic-model');
      await chat.getByLabel('Question').fill('List the tables in this model.');
      await chat.getByLabel('Send table and column descriptions typed in DataLabs').check();
      const preview = async value => {
        await button('Collapse').click();
        await page.evaluate(d => {
          const col = M.e.find(e => e.n === 'Orchard').a.find(a => a.n === 'code');
          col.d = d; markTyped(col); commit('description');
        }, value);
        await page.click('#ai-chat-reopen');
        await button('Send').click();
        // Either the check card or the refusal that names the column.
        await chat.getByRole('heading', { name: 'Check before sending' }).or(chat.getByRole('status').filter({ hasText: 'Orchard.code' })).waitFor();
      };
      const x = 'Synthetic0'.repeat(4);
      const fixtures = [`-----BEGIN PRIVATE KEY-----\n${x}\n-----END PRIVATE KEY-----`, `AKIA${'SYNTHETIC0SYNTHE'}`,
        `AIza${x}`, `password=${x}`, `pwd=${x}`, `eyJ${x}.${x}.${x}`, `postgres://app:${x}@db/shop`];
      for (const value of fixtures) {
        await preview(value);
        assert.equal(await chat.getByRole('heading', { name: 'Check before sending' }).count(), 0, 'a sensitive description must prevent Send');
        assert.equal(await button('What was sent').count(), 0, 'nothing went out');
        assert.equal(fake.connections.length, 0);
        const notice = await chat.getByRole('status').filter({ hasText: 'Orchard.code' }).innerText();
        assert.match(notice, /description/i);
        assert.doesNotMatch(await chat.innerText(), /Synthetic0|SYNTHETIC0|BEGIN PRIVATE KEY/);
        assert.equal(fake.count, 0);
      }
      console.log(`T-13: ${fixtures.length} refusals named Orchard.code without values; 0 requests.`);
      const corrected = 'Orchard variety code';
      await preview(corrected);
      const exact = await chat.getByLabel('Exact request').textContent();
      assert.equal(fake.count, 0);
      fake.script(answer('Confirmed.'));
      await button('Send').click(); await chat.getByText('Confirmed.', { exact: true }).waitFor();
      assert.equal(fake.count, 1);
      const wire = fake.requests[0].body;
      assert.deepEqual(wire, Buffer.from(exact));
      const user = JSON.parse(wire).messages.at(-1).content;
      const catalog = JSON.parse(user.split('<untrusted_data>\n')[1].split('\n</untrusted_data>')[0]);
      assert.equal(catalog.e.find(e => e.n === 'Orchard').a.find(a => a.n === 'code').d, corrected);
      assert.doesNotMatch(exact, /Synthetic0|SYNTHETIC0|BEGIN PRIVATE KEY/);
      console.log('T-13: 1 confirmed request matched the fresh preview; Orchard.code contained only the correction.');
    } finally {
      try { if (app) await app.close(); } finally { await fake.close(); }
    }
  });
};
