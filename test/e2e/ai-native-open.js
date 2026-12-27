const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, until } = require('../helpers');
const { createProvider } = require('../ai-fakes/provider');
const { addRel, validate } = require('../../model');

module.exports = test => {
  test('AI native model privacy DR-9/T-9a: eight external text paths stay local', async () => {
    const ud = tmp(), file = path.join(ud, 'external.erm');
    const entity = (id, n) => ({ id, n, x: 0, y: 0, a: [{ id: `${id}_key`, n: 'Id', t: 'INTEGER', pk: true }] });
    const model = {
      v: 2, name: 'Orchard inventory', target: 'postgres',
      e: [entity('orchard', 'Orchard'), entity('crate', 'Crate'), entity('organic', 'Organic Orchard')], r: [],
      views: [{ id: 'harvest', n: 'Harvest Summary', tb: [], x: 0, y: 0 }],
      glossary: [{ id: 'season', term: 'Harvest Season', abbr: 'HS' }],
    };
    addRel(model, 'orchard', 'crate');
    addRel(model, 'orchard', 'organic', { sub: 'x' });
    model.glossary[0].syn = [''];
    // PR5f register (plans/ai-assistant-data-rules.md): exact native ingress paths.
    const slots = [
      'e.0.bn', 'r.0.d', 'sc.0.d', 'sc.0.note', 'views.0.note',
      'glossary.0.def', 'glossary.0.syn.0', 'glossary.0.cat',
    ].map((loc, i) => [loc.split('.'), `NATIVE_EXTERNAL_${i + 1}_END`]);
    const at = (root, keys) => keys.reduce((o, key) => o?.[key], root);
    for (const [keys, marker] of slots) at(model, keys.slice(0, -1))[keys.at(-1)] = marker;
    assert.equal(validate(model), null);
    fs.writeFileSync(file, JSON.stringify(model));

    const fake = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      // Stub only selection; File > Open still reads and validates the on-disk .erm in main.
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
      await cmd(page, 'open'); await until(page, f => cur === f, file);
      const opened = await page.evaluate(() => JSON.parse(snap()));
      assert.equal(validate(opened), null);
      for (const [keys, marker] of slots) {
        assert.equal(at(opened, keys), marker, `native open must retain ${keys.join('.')}`);
        console.log(`Retained M.${keys.join('.')}: ${marker}`);
      }

      await until(page, () => !!document.getElementById('ai-ask'));
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      const card = chat.getByRole('heading', { name: 'Check before sending' });
      const share = chat.getByLabel('Send table and column descriptions typed in DataLabs');
      assert.equal(await share.isChecked(), false);
      await chat.getByLabel('Model name').fill('synthetic-model');
      await chat.getByLabel('Question').fill('Describe the orchard inventory schema.');
      const preview = async optIn => {
        await share.setChecked(optIn);
        assert.equal(await share.isChecked(), optIn);
        await button('Send').click(); await card.waitFor();
        const bytes = Buffer.from(await chat.getByLabel('Exact request').textContent());
        const user = JSON.parse(bytes).messages.find(m => m.role === 'user').content;
        for (const [keys, marker] of slots) {
          assert.ok(!bytes.includes(marker) && !user.includes(marker), `${keys.join('.')} leaked with description sharing ${optIn}`);
        }
        const catalog = JSON.parse(user.match(/<untrusted_data>\n([\s\S]+?)\n<\/untrusted_data>/)[1]);
        assert.deepEqual(catalog.e.map(({ id, n }) => [id, n]), [['E1', 'Orchard'], ['E2', 'Crate'], ['E3', 'Organic Orchard']]);
        assert.equal(catalog.e[0].a[0].pk, true);
        assert.ok(catalog.e[1].a.some(a => a.fk?.ref === 'E1.1'), 'crate FK points to orchard PK');
        assert.deepEqual(catalog.r.map(({ p, c }) => [p, c]), [['E1', 'E2'], ['E1', 'E3']]);
        assert.deepEqual(catalog.sc.map(({ p, type, mem }) => [p, type, mem]), [['E1', 'c', 'x']]);
        assert.deepEqual(catalog.views.map(({ n }) => n), ['Harvest Summary']);
        assert.deepEqual(catalog.glossary, [{ term: 'Harvest Season', abbr: 'HS' }]);
        await button('Cancel').click(); await card.waitFor({ state: 'hidden' });
        console.log(`Descriptions ${optIn ? 'on' : 'off'}: ${bytes.length} bytes; 0/8 markers; tables, PK/FK, relationships, subtype, view and glossary retained`);
        return bytes;
      };
      const off = await preview(false);
      assert.deepEqual(await preview(true), off, 'the description toggle must not change native fixture request bytes');
      assert.equal(fake.count, 0);
      assert.equal(fake.connections.length, 0);
      console.log('Off/on request bytes identical; 0 provider requests, 0 connections');
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  });
};
