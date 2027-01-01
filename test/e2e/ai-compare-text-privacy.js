const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, trackAiPreviews, until } = require('../helpers');
const { createProvider } = require('../ai-fakes/provider');
const { REGISTER } = require('../../ai-payload');
const { descMark } = require('../../model');

module.exports = test => {
  test('AI Compare text privacy: DR-9/T-9b keeps business names and relationship definitions local', async () => {
    const ud = tmp(), dest = path.join(ud, 'dest.erm'), source = path.join(ud, 'source.erm');
    const bn = 'ZZ_CompareBusinessName_ZZ', d = 'ZZ_CompareRelationshipDefinition_ZZ';
    const typed = 'ZZ_LocalTypedControl_ZZ';
    const entity = n => ({ id: n, n, pn: n, x: 0, y: 0, sec: { cls: 'public' },
      a: [{ id: `${n}_id`, n: `${n}_id`, t: 'INT', pk: true }] });
    const parent = { ...entity('harbor'), d: typed, dtyp: descMark(typed) };
    const rel = { id: 'harbor_dock', p: 'harbor', c: 'dock', ident: false, card: '1:N', opt: false, vp: 'has docks' };
    const base = { name: 'Compare text fixture', target: 'postgres', e: [parent, entity('dock')] };
    fs.writeFileSync(dest, JSON.stringify({ ...base, r: [{ ...rel, d: 'Original local definition' }] }));
    fs.writeFileSync(source, JSON.stringify({ ...base, e: [...base.e, { ...entity('orchard'), bn }], r: [{ ...rel, d }] }));
    const fake = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app;
      const capture = await trackAiPreviews(app);
      const { page } = started;
      page.setDefaultTimeout(8000);
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dest] });
      await cmd(page, 'open'); await until(page, f => cur === f, dest);
      await page.selectOption('#viewmode', 'logical'); await until(page, () => VIEW === 'logical');
      const local = () => page.evaluate(() => ({ error: validate(M),
        bn: M.e.find(e => e.id === 'orchard')?.bn, d: M.r.find(r => r.id === 'harbor_dock')?.d, relationships: M.r.length }));
      assert.deepEqual(await local(), { error: null, bn: undefined, d: 'Original local definition', relationships: 1 });

      await cmd(page, 'compare'); await page.check('#cw-body input[value=file]');
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [source] });
      const next = () => page.click('#cw-next');
      await next(); await page.locator('#cw-body input[name=cw-model]').first().check();
      await next(); await next(); await next(); await until(page, () => cw.page === 'results');
      await page.selectOption('#cw-setall', 'toCurrent');
      await stub(app, 'showMessageBox', { response: 0 });
      await page.click('#cw-finish'); await page.locator('#cw').waitFor({ state: 'hidden' });
      assert.deepEqual(await local(), { error: null, bn, d, relationships: 1 });
      console.log(`Compare locally retained e.bn=${bn} and updated r.d=${d}.`);

      await until(page, () => !!document.getElementById('ai-ask'));
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      await require('../helpers').chooseLocal(chat, 'synthetic-model');
      await chat.getByLabel('Question').fill('List the tables and their relationships.');
      for (const descriptions of [false, true]) {
        await capture(descriptions ? { descriptions: true } : {});
        if (descriptions) { await button('Send').click(); await chat.getByRole('heading', { name: 'Check before sending' }).waitFor(); }
        else await require('./support/preview-local')(page);
        const bytes = (await capture()).result.body;
        const mode = `descriptions ${descriptions ? 'on' : 'off'}`;
        for (const marker of [bn, d]) assert.ok(!bytes.includes(marker), `${mode} leaked ${marker}`);
        const user = JSON.parse(bytes).messages.find(message => message.role === 'user').content;
        const data = JSON.parse(user.match(/<untrusted_data>\n([\s\S]+?)\n<\/untrusted_data>/)[1]);
        const [harbor, dock, orchard] = data.e;
        assert.deepEqual(data.e.map(e => e.n), ['harbor', 'dock', 'orchard']);
        assert.deepEqual(orchard.a.map(({ n, pk }) => [n, pk]), [['orchard_id', true]]);
        assert.deepEqual(data.r.map(({ p, c, vp }) => [p, c, vp]), [[harbor.id, dock.id, 'has docks']]);
        assert.equal(user.includes(typed), descriptions, 'local typed control follows the description switch');
        if (descriptions) { await button('Cancel').click(); }
        assert.equal(fake.count, 0);
        assert.equal(fake.connections.length, 0);
        console.log(`${mode}: 0/2 imported markers in ${Buffer.byteLength(bytes)} request bytes; table/key/relationship structure retained; typed control ${descriptions ? 'present' : 'absent'}; 0 provider connections/requests.`);
      }
      assert.deepEqual([REGISTER.E.bn.cls, REGISTER.R.d.cls], ['I', 'I']);
    } finally {
      try { if (app) await app.close(); } finally { await fake.close(); }
    }
  });
};
